import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  conversations,
  documentFolders,
  documents,
  projectMembers,
  projects,
} from "@/db/schema";
import { sealLegacyUsage } from "@/lib/usage/quota";
import { buildChildrenMap, collectSubtree } from "./scope";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type Snapshot = {
  projects: { id: string; name: string; userId: string; folderId: string | null }[];
  sharedProjectIds: string[];
  folders: {
    id: string;
    name: string;
    userId: string;
    parentFolderId: string | null;
  }[];
  /** Documents et conversations du compte seulement. */
  documents: { id: string; folderId: string | null }[];
  conversations: { id: string; projectId: string | null }[];
};

/** `to` : utilisateur qui reçoit l'élément, null pour l'héritier choisi. */
type Moved = { id: string; to: string | null };

export type SharedHoldings = {
  /** Ses propres projets partagés : ils vont à l'héritier. */
  projects: { id: string; name: string }[];
  /** Projets d'autrui où il a des pièces ou des conversations : elles
   * reviennent au propriétaire, l'héritier n'y a peut-être pas accès. */
  returned: { name: string; ownerId: string }[];
  folderIds: string[];
  /** Dossiers dont le parent, resté personnel, partira avec le compte. */
  detachedFolderIds: string[];
  documents: Moved[];
  conversations: Moved[];
};

/**
 * Ce qu'un compte possède et dont d'autres se servent : la suppression du
 * compte l'effacerait par cascade.
 */
export function findSharedHoldings(
  userId: string,
  data: Snapshot
): SharedHoldings {
  const projectById = new Map(data.projects.map((p) => [p.id, p]));
  const folderById = new Map(data.folders.map((f) => [f.id, f]));
  const childrenByParent = buildChildrenMap(data.folders);

  const shared = data.projects.filter(
    (p) => p.userId === userId && data.sharedProjectIds.includes(p.id)
  );
  const sharedIds = new Set(shared.map((p) => p.id));
  const folderIds = new Set(
    shared.flatMap((p) =>
      p.folderId ? collectSubtree(p.folderId, childrenByParent) : []
    )
  );

  const returned = new Map<string, { name: string; ownerId: string }>();
  const giveBack = (name: string, ownerId: string) => {
    returned.set(`${ownerId} ${name}`, { name, ownerId });
    return ownerId;
  };
  // Nom du projet le plus proche au-dessus du dossier, sinon du dossier.
  const nameOf = (folderId: string): string => {
    let folder = folderById.get(folderId);
    while (folder) {
      const { id, parentFolderId } = folder;
      const project = data.projects.find((p) => p.folderId === id);
      if (project) return project.name;
      folder = parentFolderId ? folderById.get(parentFolderId) : undefined;
    }
    return folderById.get(folderId)?.name ?? folderId;
  };

  const movedDocuments: Moved[] = [];
  for (const { id, folderId } of data.documents) {
    const folder = folderId ? folderById.get(folderId) : undefined;
    if (!folder) continue;
    if (folderIds.has(folder.id)) movedDocuments.push({ id, to: null });
    else if (folder.userId !== userId) {
      movedDocuments.push({ id, to: giveBack(nameOf(folder.id), folder.userId) });
    }
  }
  const movedConversations: Moved[] = [];
  for (const { id, projectId } of data.conversations) {
    const project = projectId ? projectById.get(projectId) : undefined;
    if (!project) continue;
    if (sharedIds.has(project.id)) movedConversations.push({ id, to: null });
    else if (project.userId !== userId) {
      movedConversations.push({ id, to: giveBack(project.name, project.userId) });
    }
  }

  return {
    projects: shared.map(({ id, name }) => ({ id, name })),
    returned: [...returned.values()],
    folderIds: [...folderIds],
    detachedFolderIds: [...folderIds].filter((id) => {
      const parent = folderById.get(id)?.parentFolderId;
      return parent && !folderIds.has(parent);
    }),
    documents: movedDocuments,
    conversations: movedConversations,
  };
}

export async function getSharedHoldings(userId: string): Promise<SharedHoldings> {
  const [projectRows, members, folders, docs, convs] = await Promise.all([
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
    db
      .select({ id: documents.id, folderId: documents.folderId })
      .from(documents)
      .where(and(eq(documents.userId, userId), isNotNull(documents.folderId))),
    db
      .select({ id: conversations.id, projectId: conversations.projectId })
      .from(conversations)
      .where(
        and(eq(conversations.userId, userId), isNotNull(conversations.projectId))
      ),
  ]);
  return findSharedHoldings(userId, {
    projects: projectRows,
    sharedProjectIds: members.map((m) => m.projectId),
    folders,
    documents: docs,
    conversations: convs,
  });
}

/**
 * Applique le partage décrit par `held`. `heirId` n'est nécessaire que si le
 * compte possède des projets partagés. Le reste (non partagé) ne bouge pas. Les
 * conversations perdent la clé de provider et l'équipe d'agents, personnelles.
 */
export async function transferSharedHoldings(
  held: SharedHoldings,
  heirId: string | null
): Promise<void> {
  const byReceiver = (moved: Moved[]) => {
    const groups = new Map<string, string[]>();
    for (const { id, to } of moved) {
      const receiver = to ?? heirId;
      if (!receiver) throw new Error("Héritier manquant.");
      groups.set(receiver, [...(groups.get(receiver) ?? []), id]);
    }
    return groups;
  };

  await db.transaction(async (tx) => {
    if (held.projects.length > 0) {
      if (!heirId) throw new Error("Héritier manquant.");
      const projectIds = held.projects.map((p) => p.id);
      // Un propriétaire n'a pas de ligne de membre.
      await tx
        .delete(projectMembers)
        .where(
          and(
            inArray(projectMembers.projectId, projectIds),
            eq(projectMembers.userId, heirId)
          )
        );
      await tx
        .update(projects)
        .set({ userId: heirId })
        .where(inArray(projects.id, projectIds));
      await tx
        .update(documentFolders)
        .set({ userId: heirId })
        .where(inArray(documentFolders.id, held.folderIds));
      await tx
        .update(documentFolders)
        .set({ parentFolderId: null })
        .where(inArray(documentFolders.id, held.detachedFolderIds));
    }
    for (const [userId, ids] of byReceiver(held.documents)) {
      await tx.update(documents).set({ userId }).where(inArray(documents.id, ids));
    }
    if (held.conversations.length > 0) await sealLegacyUsage(tx);
    for (const [userId, ids] of byReceiver(held.conversations)) {
      await tx
        .update(conversations)
        .set({ userId, providerKeyId: null, pipelineId: null })
        .where(inArray(conversations.id, ids));
    }
  });
}

/**
 * Avant la suppression d'un compte : les versions qui sont à d'autres pointent
 * peut-être vers un original resté personnel, dont la cascade les emporterait.
 * La plus ancienne devient l'original de sa famille.
 */
export async function keepOthersVersions(tx: Tx, userId: string): Promise<void> {
  const original = alias(documents, "original");
  const versions = await tx
    .select({ id: documents.id, rootId: original.id })
    .from(documents)
    .innerJoin(original, eq(original.id, documents.parentDocumentId))
    .where(and(eq(original.userId, userId), ne(documents.userId, userId)))
    .orderBy(asc(documents.version), asc(documents.createdAt));
  const newRoots = new Map<string, string>();
  for (const { id, rootId } of versions) {
    const newRoot = newRoots.get(rootId);
    if (!newRoot) newRoots.set(rootId, id);
    await tx
      .update(documents)
      .set({ parentDocumentId: newRoot ?? null })
      .where(eq(documents.id, id));
  }
}
