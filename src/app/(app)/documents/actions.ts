"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNotNull, not, or } from "drizzle-orm";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/permissions";
import { db } from "@/db";
import {
  documents,
  documentFolders,
  documentChunks,
  projects,
} from "@/db/schema";
import { deleteDocumentFiles } from "@/lib/document-files";
import { recordAudit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { isStaleEmbedding } from "@/lib/rag/embed";
import {
  isLatestVersion,
  reindexDocument,
  type ReindexResult,
} from "@/lib/rag/index-document";
import { reindexUserMessages } from "@/lib/rag/message-search";
import { diffLines, collapseDiff, type DisplayOp } from "@/lib/diff/line-diff";
import { decryptDocumentText } from "@/lib/document-crypto";
import {
  accessibleProjectIds,
  userCanAccessDocument,
  userCanAccessFolder,
} from "@/lib/projects/access";
import { buildChildrenMap, collectSubtree } from "@/lib/projects/scope";

export async function deleteDocument(id: string): Promise<void> {
  const userId = await requireUserId();

  // Partage : un collaborateur peut supprimer un document du projet partagé
  // (« membre = accès complet », choix MVP). L'autorisation passe par le
  // périmètre du projet, plus par le seul propriétaire du document.
  if (!(await userCanAccessDocument(userId, id))) return;

  const [doc] = await db
    .select({
      filename: documents.filename,
      parentDocumentId: documents.parentDocumentId,
    })
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1);

  if (!doc) return;

  // Toutes les versions partent, comme l'annonce la confirmation. Une version
  // rangée hors du périmètre de l'utilisateur n'est pas à lui : on la garde,
  // sauf si la racine est supprimée (la cascade l'emporte de toute façon).
  const rootId = doc.parentDocumentId ?? id;
  const family = await db
    .select({
      id: documents.id,
      storageKey: documents.storageKey,
      previewStorageKey: documents.previewStorageKey,
    })
    .from(documents)
    .where(or(eq(documents.id, rootId), eq(documents.parentDocumentId, rootId)));
  let removed = family;
  if (!(await userCanAccessDocument(userId, rootId))) {
    const allowed = await Promise.all(
      family.map((d) => userCanAccessDocument(userId, d.id))
    );
    removed = family.filter((_, i) => allowed[i]);
  }

  await db.delete(documents).where(
    inArray(
      documents.id,
      removed.map((d) => d.id)
    )
  );

  await deleteDocumentFiles(removed);

  await recordAudit({
    userId,
    action: "doc.delete",
    target: doc.filename,
  });

  revalidatePath("/documents");
  revalidatePath("/chat");
}

/** R6 : réindexation RAG d'un document (reprise après ajout d'un backend
 * ou échec d'embedding). Idempotent — remplace les chunks existants. */
export async function reindexDocumentAction(
  documentId: string
): Promise<ReindexResult | { ok: false; reason: "rate_limited" }> {
  const userId = await requireUserId();
  if (!(await rateLimit("upload", userId)).allowed) {
    return { ok: false, reason: "rate_limited" };
  }
  const result = await reindexDocument(userId, documentId);
  revalidatePath("/documents");
  return result;
}

/** R6 : réindexe les documents de l'utilisateur, dans leur dernière version.
 * Par défaut (`onlyUnindexed: true`), ignore les documents déjà indexés
 * avec le modèle d'embedding en vigueur. `onlyUnindexed: false` force la
 * ré-indexation complète. Les conversations de projet suivent. */
export async function reindexAllDocumentsAction(
  opts: { onlyUnindexed?: boolean } = {}
): Promise<{
  indexed: number;
  failed: number;
  noKey: boolean;
  skipped: number;
  messagesOk: boolean;
  limited?: true;
}> {
  const { onlyUnindexed = true } = opts;
  const userId = await requireUserId();
  if (!(await rateLimit("upload", userId)).allowed) {
    return {
      indexed: 0,
      failed: 0,
      noKey: false,
      skipped: 0,
      messagesOk: false,
      limited: true,
    };
  }

  const allDocs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.userId, userId),
        isLatestVersion(),
        or(
          isNotNull(documents.extractedText),
          isNotNull(documents.encExtractedText)
        )
      )
    );

  let docsToProcess = allDocs;
  let skipped = 0;

  if (onlyUnindexed && allDocs.length > 0) {
    const indexedRows = await db
      .selectDistinct({ id: documentChunks.documentId })
      .from(documentChunks)
      .innerJoin(documents, eq(documentChunks.documentId, documents.id))
      .where(
        and(
          eq(documents.userId, userId),
          not(isStaleEmbedding(documentChunks.embeddingModel))
        )
      );
    const indexedSet = new Set(indexedRows.map((r) => r.id));
    const unindexed = allDocs.filter((d) => !indexedSet.has(d.id));
    skipped = allDocs.length - unindexed.length;
    docsToProcess = unindexed;
  }

  let indexed = 0;
  let failed = 0;
  let noKey = false;
  for (const d of docsToProcess) {
    const r = await reindexDocument(userId, d.id);
    if (r.ok) indexed += 1;
    else {
      failed += 1;
      if (r.reason === "no_mistral_key") noKey = true;
    }
  }
  const messagesOk = await reindexUserMessages(userId, {
    onlyStale: onlyUnindexed,
  });
  revalidatePath("/documents");
  return { indexed, failed, noKey, skipped, messagesOk };
}

const folderNameSchema = z.string().trim().min(1).max(80);

export async function createFolder(
  name: string,
  parentFolderId: string | null
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const userId = await requireUserId();
  const parsed = folderNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false, error: "Nom invalide." };

  // Le sous-dossier hérite du propriétaire de son parent. Dans un projet
  // partagé, un collaborateur crée donc un dossier appartenant au propriétaire
  // du projet — indispensable pour que `getProjectScope` (qui résout les
  // dossiers du sous-arbre via `userId = owner`) le voie rester dans le
  // périmètre. À la racine (pas de parent), le dossier reste perso.
  let ownerId = userId;
  if (parentFolderId) {
    const [parent] = await db
      .select({ ownerId: documentFolders.userId })
      .from(documentFolders)
      .where(eq(documentFolders.id, parentFolderId))
      .limit(1);
    if (!parent || !(await userCanAccessFolder(userId, parentFolderId))) {
      return { ok: false, error: "Dossier parent introuvable." };
    }
    ownerId = parent.ownerId;
  }

  const [row] = await db
    .insert(documentFolders)
    .values({ userId: ownerId, name: parsed.data, parentFolderId })
    .returning({ id: documentFolders.id });

  revalidatePath("/documents");
  return { ok: true, id: row.id };
}

export async function renameFolder(
  id: string,
  name: string
): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  const parsed = folderNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false };
  if (!(await userCanAccessFolder(userId, id))) return { ok: false };
  await db
    .update(documentFolders)
    .set({ name: parsed.data })
    .where(eq(documentFolders.id, id));
  revalidatePath("/documents");
  return { ok: true };
}

/**
 * Supprime un dossier. ON DELETE CASCADE supprime aussi les sous-dossiers ;
 * les documents qu'il contenait passent à folderId = NULL (ON DELETE SET
 * NULL) : ils remontent à la racine, jamais perdus. Chez un autre (projet
 * partagé), ils remontent au dossier parent, pour rester dans le projet.
 *
 * Refusé si le dossier contient la racine d'un projet, ou l'est : le projet
 * perdrait tous ses documents.
 */
export async function deleteFolder(id: string): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  if (!(await userCanAccessFolder(userId, id))) return { ok: false };
  const folders = await db
    .select({
      id: documentFolders.id,
      parentFolderId: documentFolders.parentFolderId,
      ownerId: documentFolders.userId,
    })
    .from(documentFolders);
  const subtree = collectSubtree(id, buildChildrenMap(folders));
  const [rooted] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(inArray(projects.folderId, subtree))
    .limit(1);
  if (rooted) return { ok: false };

  const folder = folders.find((f) => f.id === id);
  await db.transaction(async (tx) => {
    if (folder && folder.ownerId !== userId) {
      await tx
        .update(documents)
        .set({ folderId: folder.parentFolderId })
        .where(inArray(documents.folderId, subtree));
    }
    await tx.delete(documentFolders).where(eq(documentFolders.id, id));
  });
  revalidatePath("/documents");
  return { ok: true };
}

export async function moveDocumentToFolder(
  documentId: string,
  folderId: string | null
): Promise<{ ok: boolean }> {
  const userId = await requireUserId();

  // Le document doit être accessible (perso ou dans un projet partagé) et, si
  // une cible est fournie, le dossier de destination doit l'être aussi.
  if (!(await userCanAccessDocument(userId, documentId))) return { ok: false };
  if (folderId && !(await userCanAccessFolder(userId, folderId))) {
    return { ok: false };
  }

  // Le document d'un autre ne sort pas du projet qui y donne accès.
  const [doc] = await db
    .select({ ownerId: documents.userId, folderId: documents.folderId })
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);
  if (!doc) return { ok: false };
  if (doc.ownerId !== userId) {
    const [from, to] = await Promise.all([
      accessibleProjectIds(userId, doc.folderId),
      accessibleProjectIds(userId, folderId),
    ]);
    if (!from.some((id) => to.includes(id))) return { ok: false };
  }

  await db
    .update(documents)
    .set({ folderId })
    .where(eq(documents.id, documentId));

  revalidatePath("/documents");
  return { ok: true };
}

export type VersionDiffResult =
  | {
      ok: true;
      ops: DisplayOp[];
      truncated: boolean;
      older: { version: number; filename: string };
      newer: { version: number; filename: string };
    }
  | { ok: false; error: string };

/** Borne dure du payload de diff renvoyé (lignes affichables, contexte inclus). */
const MAX_DIFF_OPS = 4000;

/**
 * H19 — compare le texte extrait de deux versions d'un même document.
 * Sécurité : les deux ids doivent appartenir à l'utilisateur ET à la même
 * famille de versions (root = parentDocumentId ?? id). On replie les plages
 * inchangées et on plafonne le nombre de lignes renvoyées.
 */
export async function getDocumentVersionDiff(
  aId: string,
  bId: string
): Promise<VersionDiffResult> {
  const userId = await requireUserId();

  const rows = await db
    .select({
      id: documents.id,
      version: documents.version,
      filename: documents.filename,
      parentDocumentId: documents.parentDocumentId,
      extractedText: documents.extractedText,
      encDek: documents.encDek,
      encExtractedText: documents.encExtractedText,
      extractedTextNonce: documents.extractedTextNonce,
    })
    .from(documents)
    .where(and(inArray(documents.id, [aId, bId]), eq(documents.userId, userId)));

  const a = rows.find((r) => r.id === aId);
  const b = rows.find((r) => r.id === bId);
  if (!a || !b) return { ok: false, error: "Version introuvable." };

  const rootA = a.parentDocumentId ?? a.id;
  const rootB = b.parentDocumentId ?? b.id;
  if (rootA !== rootB) {
    return {
      ok: false,
      error: "Ces documents n'appartiennent pas à la même famille de versions.",
    };
  }

  const [aText, bText] = await Promise.all([
    decryptDocumentText(a),
    decryptDocumentText(b),
  ]);
  if (aText == null || bText == null) {
    return {
      ok: false,
      error:
        "Le texte d'au moins une version n'a pas pu être extrait — comparaison impossible.",
    };
  }

  // Toujours différ l'ancienne version vers la plus récente.
  const [older, newer] = a.version <= b.version ? [a, b] : [b, a];
  const oldText = a.version <= b.version ? aText : bText;
  const newText = a.version <= b.version ? bText : aText;

  const { ops, truncated: dpTruncated } = diffLines(oldText, newText);
  const collapsed = collapseDiff(ops);
  const truncated = dpTruncated || collapsed.length > MAX_DIFF_OPS;

  return {
    ok: true,
    ops: truncated ? collapsed.slice(0, MAX_DIFF_OPS) : collapsed,
    truncated,
    older: { version: older.version, filename: older.filename },
    newer: { version: newer.version, filename: newer.filename },
  };
}
