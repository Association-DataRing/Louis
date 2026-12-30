"use server";

import { z } from "zod";
import { requireUserId } from "@/lib/auth/permissions";
import {
  listAttachableDocuments,
  listConversations,
  searchOwnDocuments,
} from "@/lib/search/lists";

// Appelables depuis le navigateur : le périmètre vient toujours de la session,
// jamais des arguments.
const querySchema = z.string().max(200);
const limitSchema = z.number().int().min(1).max(5000);

export async function searchConversations(query: string, limit: number) {
  const userId = await requireUserId();
  return listConversations(userId, {
    query: querySchema.parse(query),
    limit: limitSchema.parse(limit),
  });
}

export async function searchPalette(query: string) {
  const userId = await requireUserId();
  const q = querySchema.parse(query);
  const [conversations, documents] = await Promise.all([
    listConversations(userId, { query: q, limit: 20 }),
    searchOwnDocuments(userId, q, 20),
  ]);
  return { conversations: conversations.items, documents };
}

export async function searchAttachableDocuments(query: string) {
  const userId = await requireUserId();
  return listAttachableDocuments(userId, querySchema.parse(query));
}
