import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLog,
  projects,
  projectMembers,
  users,
  documents,
  documentFolders,
} from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { buildChildrenMap, collectSubtree } from "./scope";

/**
 * Brique d'autorisation centrale du partage de projet. Tout accès à un projet
 * (page, conversations, documents, RAG, outils) passe par `resolveProjectAccess`
 * plutôt que par un `eq(projects.userId, currentUser)` dispersé.
 *
 * Modèle MVP (intra-cabinet, « membre = accès complet ») :
 *  - le PROPRIÉTAIRE (`projects.userId`) a tous les droits ;
 *  - un MEMBRE (ligne dans `project_members`) a un accès lecture + écriture au
 *    périmètre du projet ;
 *  - un ADMIN du cabinet a accès (gestion centralisée — choix MVP assumé : un
 *    admin a déjà des pouvoirs étendus sur l'instance).
 *
 * Le périmètre documentaire reste celui du PROPRIÉTAIRE (`ownerId`) : les
 * dossiers/documents du projet lui appartiennent. Les helpers de scope doivent
 * donc être appelés avec `access.ownerId`, pas avec l'utilisateur courant.
 */
export type ProjectAccess = {
  projectId: string;
  projectName: string;
  ownerId: string;
  isOwner: boolean;
  isMember: boolean;
  isAdmin: boolean;
  /** Peut ajouter/retirer des collaborateurs : propriétaire ou admin. */
  canManage: boolean;
};

/**
 * Résout l'accès de `currentUserId` au projet. Renvoie `null` si le projet
 * n'existe pas ou si l'utilisateur n'y a aucun droit (ni propriétaire, ni
 * membre, ni admin).
 */
export async function resolveProjectAccess(
  currentUserId: string,
  projectId: string
): Promise<ProjectAccess | null> {
  const [project] = await db
    .select({ ownerId: projects.userId, name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) return null;

  const isOwner = project.ownerId === currentUserId;

  let isMember = false;
  let isAdmin = false;
  if (!isOwner) {
    const [[member], [u]] = await Promise.all([
      db
        .select({ id: projectMembers.id })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            eq(projectMembers.userId, currentUserId)
          )
        )
        .limit(1),
      db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, currentUserId))
        .limit(1),
    ]);
    isMember = Boolean(member);
    isAdmin = u?.role === "admin";
  }

  if (!isOwner && !isMember && !isAdmin) return null;

  return {
    projectId,
    projectName: project.name,
    ownerId: project.ownerId,
    isOwner,
    isMember,
    isAdmin,
    canManage: isOwner || isAdmin,
  };
}

/** Un même projet rouvert ou rafraîchi dans ce délai compte pour une visite. */
const ADMIN_VISIT = sql`interval '5 minutes'`;

/**
 * Trace la consultation d'un projet par un admin qui n'en est ni propriétaire
 * ni membre. À appeler depuis une page. Une action serveur ré-affiche la page :
 * d'où le dédoublonnage, fait en base car rien de fiable ne la distingue d'une
 * visite dans la requête.
 */
export async function auditAdminAccess(
  userId: string,
  { projectId, projectName, isOwner, isMember }: ProjectAccess
): Promise<void> {
  if (isOwner || isMember) return;
  const action = "project.admin.access";
  const [recent] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.userId, userId),
        eq(auditLog.action, action),
        sql`${auditLog.meta}->>'projectId' = ${projectId}`,
        sql`${auditLog.createdAt} > now() - ${ADMIN_VISIT}`
      )
    )
    .limit(1);
  if (recent) return;
  await recordAudit({ userId, action, target: projectName, meta: { projectId } });
}

/**
 * IDs des projets accessibles à un utilisateur : ceux qu'il possède + ceux qui
 * lui sont partagés. (N'inclut pas « tous les projets » pour un admin, afin de
 * ne pas noyer sa liste — un admin accède aux autres projets par lien direct.)
 */
export async function listAccessibleProjectIds(
  userId: string
): Promise<{ owned: string[]; member: string[] }> {
  const [owned, member] = await Promise.all([
    db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.userId, userId)),
    db
      .select({ id: projectMembers.projectId })
      .from(projectMembers)
      .where(eq(projectMembers.userId, userId)),
  ]);
  return {
    owned: owned.map((r) => r.id),
    member: member.map((r) => r.id),
  };
}

/**
 * Projets accessibles à `userId` dont le périmètre (sous-arbre du
 * dossier-racine) contient ce dossier.
 */
export async function accessibleProjectIds(
  userId: string,
  folderId: string | null
): Promise<string[]> {
  if (!folderId) return [];
  // Remonte la chaîne des dossiers parents (du dossier donné jusqu'à la
  // racine) puis cherche un projet dont le dossier-racine est un de ces
  // ancêtres, et ne garde que ceux auxquels l'utilisateur a accès.
  const folders = await db
    .select({
      id: documentFolders.id,
      parentFolderId: documentFolders.parentFolderId,
    })
    .from(documentFolders);
  const parentById = new Map(folders.map((f) => [f.id, f.parentFolderId]));
  const ancestry = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !ancestry.has(cur)) {
    ancestry.add(cur);
    cur = parentById.get(cur) ?? null;
  }

  const owningProjects = await db
    .select({ id: projects.id })
    .from(projects)
    .where(inArray(projects.folderId, Array.from(ancestry)));

  const accessible: string[] = [];
  for (const p of owningProjects) {
    if (await resolveProjectAccess(userId, p.id)) accessible.push(p.id);
  }
  return accessible;
}

/**
 * Un utilisateur peut accéder à un document s'il en est propriétaire, OU si le
 * document est rangé dans le périmètre (sous-arbre du dossier-racine) d'un
 * projet auquel il a accès. Sert au contrôle d'accès des routes documents
 * (preview / file) en contexte collaboratif.
 */
export async function userCanAccessDocument(
  userId: string,
  documentId: string
): Promise<boolean> {
  const [doc] = await db
    .select({ ownerId: documents.userId, folderId: documents.folderId })
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);
  if (!doc) return false;
  if (doc.ownerId === userId) return true;
  return (await accessibleProjectIds(userId, doc.folderId)).length > 0;
}

/**
 * Un utilisateur peut écrire dans un dossier s'il en est propriétaire, ou si
 * le dossier appartient au périmètre d'un projet auquel il a accès (un
 * collaborateur peut déposer un document dans le dossier du projet partagé).
 */
export async function userCanAccessFolder(
  userId: string,
  folderId: string
): Promise<boolean> {
  const [folder] = await db
    .select({ ownerId: documentFolders.userId })
    .from(documentFolders)
    .where(eq(documentFolders.id, folderId))
    .limit(1);
  if (!folder) return false;
  if (folder.ownerId === userId) return true;
  return (await accessibleProjectIds(userId, folderId)).length > 0;
}

/**
 * IDs des documents accessibles à `userId` via un projet PARTAGÉ (où il est
 * MEMBRE, pas propriétaire) : tous les documents rangés dans le sous-arbre du
 * dossier-racine de chaque projet partagé. Sert au picker de documents du chat,
 * pour proposer les documents des projets partagés en plus des documents perso.
 *
 * Ne couvre volontairement PAS les projets owned (déjà listés par le filtre
 * `documents.userId = userId`) ni les projets accessibles en tant qu'admin
 * (cf. note de `listAccessibleProjectIds` : un admin y accède par lien direct,
 * pour ne pas noyer ses listes).
 */
export async function listSharedDocumentIds(userId: string): Promise<string[]> {
  const memberProjects = await db
    .select({ folderId: projects.folderId })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(eq(projectMembers.userId, userId));

  const roots = memberProjects
    .map((p) => p.folderId)
    .filter((id): id is string => Boolean(id));
  if (roots.length === 0) return [];

  // Pas de filtre userId : les sous-arbres traversent les dossiers du
  // propriétaire (le périmètre du projet lui appartient).
  const folders = await db
    .select({
      id: documentFolders.id,
      parentFolderId: documentFolders.parentFolderId,
    })
    .from(documentFolders);
  const childrenByParent = buildChildrenMap(folders);

  const allowed = new Set<string>();
  for (const root of roots) {
    for (const id of collectSubtree(root, childrenByParent)) allowed.add(id);
  }
  if (allowed.size === 0) return [];

  const docs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(inArray(documents.folderId, Array.from(allowed)));
  return docs.map((d) => d.id);
}

export type CollaboratorView = {
  userId: string;
  name: string;
  email: string;
  addedAt: Date;
};

/**
 * Liste les collaborateurs (membres) d'un projet, avec leur identité. Ne fait
 * AUCUN contrôle d'accès — l'appelant doit l'avoir validé via
 * `resolveProjectAccess`.
 */
export async function listProjectCollaborators(
  projectId: string
): Promise<CollaboratorView[]> {
  const rows = await db
    .select({
      userId: projectMembers.userId,
      name: users.name,
      email: users.email,
      addedAt: projectMembers.createdAt,
    })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(eq(projectMembers.projectId, projectId));
  return rows;
}

export type AddableUser = { id: string; name: string; email: string };

/**
 * Comptes du cabinet pouvant être ajoutés comme collaborateurs : tous les
 * utilisateurs actifs sauf le propriétaire et les membres déjà présents.
 */
export async function listAddableUsers(
  projectId: string,
  ownerId: string
): Promise<AddableUser[]> {
  const existing = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId));
  const excluded = new Set<string>([ownerId, ...existing.map((r) => r.userId)]);

  const all = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.isActive, true));

  return all.filter((u) => !excluded.has(u.id));
}
