import { and, asc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { documents } from "@/db/schema";
import { accessibleProjectIds } from "@/lib/projects/access";

type Version = {
  id: string;
  userId: string;
  version: number;
  folderId: string | null;
  parentDocumentId: string | null;
};

/** Toutes les versions d'un document, original compris. */
function familyOf(rootId: string): SQL | undefined {
  return or(eq(documents.id, rootId), eq(documents.parentDocumentId, rootId));
}

/**
 * Inscrit un document. Une révision (`parentDocumentId`) prend le numéro suivant
 * de sa famille, original verrouillé : deux enregistrements simultanés
 * recevraient sinon le même.
 */
export async function insertDocument(
  values: Omit<typeof documents.$inferInsert, "version">
): Promise<{ id: string; version: number }> {
  return db.transaction(async (tx) => {
    let version = 1;
    if (values.parentDocumentId) {
      const rootId = values.parentDocumentId;
      await tx
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.id, rootId))
        .for("update");
      const [{ max }] = await tx
        .select({ max: sql<number>`coalesce(max(${documents.version}), 0)::int` })
        .from(documents)
        .where(familyOf(rootId));
      version = max + 1;
    }
    const [row] = await tx
      .insert(documents)
      .values({ ...values, version })
      .returning({ id: documents.id, version: documents.version });
    return row;
  });
}

/**
 * Supprimer un document retire aussi ses versions antérieures, mais seulement
 * celles qu'on voit avec lui : même dossier, même propriétaire. Une version plus
 * récente rangée ailleurs, ou celle d'un collègue, reste.
 */
export function splitRemovedVersions<T extends Version>(family: T[], target: T) {
  const removed = family.filter(
    (d) =>
      d.id === target.id ||
      (d.version < target.version &&
        d.folderId === target.folderId &&
        d.userId === target.userId)
  );
  return { removed, kept: family.filter((d) => !removed.includes(d)) };
}

/**
 * Rend les fichiers à effacer et, s'il faut le réindexer, le document qui
 * redevient la dernière version (son index était parti avec la suivante).
 */
export async function deleteVersions(documentId: string) {
  return db.transaction(async (tx) => {
    const fields = {
      id: documents.id,
      userId: documents.userId,
      version: documents.version,
      folderId: documents.folderId,
      parentDocumentId: documents.parentDocumentId,
      filename: documents.filename,
      storageKey: documents.storageKey,
      previewStorageKey: documents.previewStorageKey,
    };
    const [target] = await tx
      .select(fields)
      .from(documents)
      .where(eq(documents.id, documentId))
      .limit(1);
    if (!target) return null;
    const rootId = target.parentDocumentId ?? target.id;
    const family = await tx
      .select(fields)
      .from(documents)
      .where(familyOf(rootId))
      .orderBy(asc(documents.version), asc(documents.createdAt))
      .for("update");
    const { removed, kept } = splitRemovedVersions(
      family,
      family.find((d) => d.id === documentId) ?? target
    );

    // L'original part : la plus ancienne version restante prend sa place, sinon
    // la cascade emporterait les autres.
    if (kept.length > 0 && !kept.some((d) => d.id === rootId)) {
      const newRoot = kept[0].id;
      for (const d of kept) {
        await tx
          .update(documents)
          .set({ parentDocumentId: d.id === newRoot ? null : newRoot })
          .where(eq(documents.id, d.id));
      }
    }
    for (const d of removed) {
      await tx.delete(documents).where(eq(documents.id, d.id));
    }
    const last = kept.at(-1);
    return {
      filename: target.filename,
      removed,
      latestAgain: last && last.version < target.version ? last : null,
    };
  });
}

/**
 * Déplace un document avec ses autres versions du même dossier. Celles d'un
 * collègue ne suivent que si la destination reste dans un projet commun.
 */
export async function moveVersions(
  userId: string,
  documentId: string,
  to: { folderId: string | null; projectId?: string | null }
): Promise<boolean> {
  const [doc] = await db
    .select({
      ownerId: documents.userId,
      folderId: documents.folderId,
      parentDocumentId: documents.parentDocumentId,
    })
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);
  if (!doc) return false;
  const [from, target] = await Promise.all([
    accessibleProjectIds(userId, doc.folderId),
    accessibleProjectIds(userId, to.folderId),
  ]);
  const sameProject = from.some((id) => target.includes(id));
  if (doc.ownerId !== userId && !sameProject) return false;

  await db
    .update(documents)
    .set(to)
    .where(
      and(
        familyOf(doc.parentDocumentId ?? documentId),
        doc.folderId
          ? eq(documents.folderId, doc.folderId)
          : isNull(documents.folderId),
        sameProject ? undefined : eq(documents.userId, userId)
      )
    );
  return true;
}
