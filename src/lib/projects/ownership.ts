import { and, eq, inArray, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  conversations,
  documentFolders,
  documents,
  projectMembers,
  projects,
} from "@/db/schema";
import { buildChildrenMap, collectSubtree } from "./scope";

type Snapshot = {
  projects: { id: string; name: string; userId: string; folderId: string | null }[];
  sharedProjectIds: string[];
  folders: {
    id: string;
    name: string;
    userId: string;
    parentFolderId: string | null;
  }[];
  documents: {
    id: string;
    userId: string;
    folderId: string | null;
    parentDocumentId: string | null;
  }[];
};

export type SharedHoldings = {
  /** Projets (à défaut, dossiers) à nommer à l'administrateur. */
  names: string[];
  projectIds: string[];
  folderIds: string[];
  /** Dossiers dont le parent, resté personnel, partira avec le compte. */
  detachedFolderIds: string[];
  documentIds: string[];
};

/**
 * Ce qu'un compte possède et dont d'autres se servent : la suppression du
 * compte l'effacerait par cascade. Les documents suivent par famille entière,
 * car supprimer l'original (v1) efface aussi ses versions.
 */
export function findSharedHoldings(
  userId: string,
  { projects, sharedProjectIds, folders, documents }: Snapshot
): SharedHoldings {
  const shared = projects.filter(
    (p) => p.userId === userId && sharedProjectIds.includes(p.id)
  );
  const childrenByParent = buildChildrenMap(folders);
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const folderIds = new Set(
    shared.flatMap((p) =>
      p.folderId ? collectSubtree(p.folderId, childrenByParent) : []
    )
  );

  const isShared = (d: Snapshot["documents"][number]) =>
    d.userId !== userId ||
    (d.folderId !== null &&
      (folderIds.has(d.folderId) ||
        folderById.get(d.folderId)?.userId !== userId));
  const rootOf = (d: Snapshot["documents"][number]) =>
    d.parentDocumentId ?? d.id;
  const sharedRoots = new Set(documents.filter(isShared).map(rootOf));
  const moving = documents.filter(
    (d) => d.userId === userId && sharedRoots.has(rootOf(d))
  );

  // Nom du projet le plus proche au-dessus du dossier, sinon du dossier.
  const nameOf = (folderId: string | null): string | undefined => {
    let folder = folderId ? folderById.get(folderId) : undefined;
    const own = folder?.name;
    while (folder) {
      const project = projects.find((p) => p.folderId === folder!.id);
      if (project) return project.name;
      folder = folder.parentFolderId
        ? folderById.get(folder.parentFolderId)
        : undefined;
    }
    return own;
  };
  const names = [
    ...shared.map((p) => p.name),
    ...moving.map((d) => nameOf(d.folderId)),
  ].filter((n): n is string => n !== undefined);

  return {
    names: [...new Set(names)],
    projectIds: shared.map((p) => p.id),
    folderIds: [...folderIds],
    detachedFolderIds: [...folderIds].filter((id) => {
      const parent = folderById.get(id)?.parentFolderId;
      return parent && !folderIds.has(parent);
    }),
    documentIds: moving.map((d) => d.id),
  };
}

export async function getSharedHoldings(userId: string): Promise<SharedHoldings> {
  const parent = alias(documents, "parent");
  const columns = {
    id: documents.id,
    userId: documents.userId,
    folderId: documents.folderId,
    parentDocumentId: documents.parentDocumentId,
  };
  const [projectRows, members, folders, own, othersVersions] = await Promise.all([
    db
      .select({
        id: projects.id,
        name: projects.name,
        userId: projects.userId,
        folderId: projects.folderId,
      })
      .from(projects),
    db
      .selectDistinct({ projectId: projectMembers.projectId })
      .from(projectMembers),
    db
      .select({
        id: documentFolders.id,
        name: documentFolders.name,
        userId: documentFolders.userId,
        parentFolderId: documentFolders.parentFolderId,
      })
      .from(documentFolders),
    db.select(columns).from(documents).where(eq(documents.userId, userId)),
    // Versions déposées par des confrères sur ses originaux.
    db
      .select(columns)
      .from(documents)
      .innerJoin(parent, eq(parent.id, documents.parentDocumentId))
      .where(and(eq(parent.userId, userId), ne(documents.userId, userId))),
  ]);
  return findSharedHoldings(userId, {
    projects: projectRows,
    sharedProjectIds: members.map((m) => m.projectId),
    folders,
    documents: [...own, ...othersVersions],
  });
}

/**
 * Donne à `toUserId` ce que `fromUserId` partage. Ses conversations rattachées
 * à un projet partagé suivent, sans sa clé de provider : l'équipe les lit et les
 * poursuit. Le reste (non partagé) ne bouge pas.
 */
export async function transferSharedHoldings(
  fromUserId: string,
  toUserId: string
): Promise<SharedHoldings> {
  const held = await getSharedHoldings(fromUserId);
  const mine = { userId: toUserId };
  await db.transaction(async (tx) => {
    // Un propriétaire n'a pas de ligne de membre.
    await tx
      .delete(projectMembers)
      .where(
        and(
          inArray(projectMembers.projectId, held.projectIds),
          eq(projectMembers.userId, toUserId)
        )
      );
    await tx.update(projects).set(mine).where(inArray(projects.id, held.projectIds));
    await tx
      .update(documentFolders)
      .set(mine)
      .where(inArray(documentFolders.id, held.folderIds));
    await tx
      .update(documentFolders)
      .set({ parentFolderId: null })
      .where(inArray(documentFolders.id, held.detachedFolderIds));
    await tx
      .update(documents)
      .set(mine)
      .where(inArray(documents.id, held.documentIds));
    // Les projets transférés ne sont déjà plus à lui : restent ceux des autres.
    await tx
      .update(conversations)
      .set({ ...mine, providerKeyId: null })
      .where(
        and(
          eq(conversations.userId, fromUserId),
          inArray(
            conversations.projectId,
            tx
              .select({ id: projects.id })
              .from(projects)
              .where(ne(projects.userId, fromUserId))
          )
        )
      );
  });
  return held;
}
