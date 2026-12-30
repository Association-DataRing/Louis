import { and, desc, eq, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { conversations, documents } from "@/db/schema";
import {
  listAccessibleProjectIds,
  listSharedDocumentIds,
} from "@/lib/projects/access";

/** Taille d'une page de la barre latérale. */
export const PAGE_SIZE = 50;

/** « contient `query` », où % et _ sont de simples caractères. */
function contains(query: string): string {
  return `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
}

export type ConversationListItem = {
  id: string;
  title: string;
  projectId: string | null;
  pinnedAt: Date | null;
};

/**
 * Conversations visibles par l'utilisateur : les siennes, plus celles des
 * projets partagés dont il est membre. Épinglées d'abord, puis récentes.
 */
export async function listConversations(
  userId: string,
  { query = "", limit = PAGE_SIZE }: { query?: string; limit?: number } = {}
): Promise<{ items: ConversationListItem[]; hasMore: boolean }> {
  const { member } = await listAccessibleProjectIds(userId);
  const rows = await db
    .select({
      id: conversations.id,
      title: conversations.title,
      projectId: conversations.projectId,
      pinnedAt: conversations.pinnedAt,
    })
    .from(conversations)
    .where(
      and(
        or(
          eq(conversations.userId, userId),
          member.length > 0
            ? inArray(conversations.projectId, member)
            : undefined
        ),
        query.trim() ? ilike(conversations.title, contains(query)) : undefined
      )
    )
    .orderBy(
      sql`${conversations.pinnedAt} desc nulls last`,
      desc(conversations.updatedAt)
    )
    .limit(limit + 1);
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** Documents propres à l'utilisateur, par nom : la palette ouvre /documents, qui
 * ne montre que ceux-là. */
export async function searchOwnDocuments(
  userId: string,
  query: string,
  limit: number
): Promise<{ id: string; filename: string; folderId: string | null }[]> {
  return db
    .select({
      id: documents.id,
      filename: documents.filename,
      folderId: documents.folderId,
    })
    .from(documents)
    .where(
      and(
        eq(documents.userId, userId),
        ilike(documents.filename, contains(query))
      )
    )
    .orderBy(desc(documents.createdAt))
    .limit(limit);
}

export type AttachableDocument = {
  id: string;
  filename: string;
  sizeBytes: number;
  folderId: string | null;
};

/**
 * Documents joignables au chat : ceux de l'utilisateur et ceux des projets
 * partagés avec lui, à condition que leur texte ait été extrait.
 */
export async function listAttachableDocuments(
  userId: string,
  query = ""
): Promise<AttachableDocument[]> {
  const sharedIds = await listSharedDocumentIds(userId);
  return db
    .select({
      id: documents.id,
      filename: documents.filename,
      sizeBytes: documents.sizeBytes,
      folderId: documents.folderId,
    })
    .from(documents)
    .where(
      and(
        or(
          eq(documents.userId, userId),
          sharedIds.length > 0 ? inArray(documents.id, sharedIds) : undefined
        ),
        or(
          isNotNull(documents.extractedText),
          isNotNull(documents.encExtractedText)
        ),
        query.trim() ? ilike(documents.filename, contains(query)) : undefined
      )
    )
    .orderBy(desc(documents.createdAt))
    .limit(PAGE_SIZE);
}
