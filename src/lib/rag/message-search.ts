import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { conversations, messageChunks, messages } from "@/db/schema";
import { chunkText } from "./chunk";
import { RRF_K } from "./search";
import {
  embeddingModelId,
  embedQuery,
  embedTexts,
  isStaleEmbedding,
  NoEmbeddingProviderError,
} from "./embed";

export type MessageHit = {
  conversationId: string;
  conversationTitle: string;
  role: string;
  content: string;
  createdAt: Date;
  similarity: number;
};

/** `db.execute` rend les dates en texte, sans la conversion de Drizzle. */
function toHits(rows: unknown): MessageHit[] {
  return (rows as MessageHit[]).map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt),
  }));
}

/**
 * Recherche HYBRIDE (vecteur + mot-clé) dans l'historique des conversations
 * d'un projet. Jointure message_chunks → messages → conversations pour ne
 * garder que les conversations de l'utilisateur rattachées au projet. La
 * conversation courante peut être exclue. Dégrade en mot-clé pur sans embedding.
 */
export async function searchProjectMessages(
  userId: string,
  projectId: string,
  query: string,
  options?: { excludeConversationId?: string | null; limit?: number }
): Promise<MessageHit[]> {
  const limit = options?.limit ?? 6;
  const candidates = limit * 3;
  const exclude = options?.excludeConversationId ?? null;
  // Périmètre = le projet (frontière d'autorisation, déjà vérifiée en amont).
  // Pas de filtre c.user_id : l'historique d'un projet partagé couvre les
  // conversations de TOUS les membres (collaboration).
  const scope = exclude
    ? sql`c.project_id = ${projectId} AND c.id <> ${exclude}::uuid`
    : sql`c.project_id = ${projectId}`;

  let queryEmbedding: number[] | null = null;
  try {
    queryEmbedding = await embedQuery(userId, query);
  } catch (err) {
    if (!(err instanceof NoEmbeddingProviderError)) throw err;
  }

  if (!queryEmbedding) {
    const rows = await db.execute(sql`
      SELECT c.id AS "conversationId", c.title AS "conversationTitle",
             m.role AS "role", mc.content AS "content", m.created_at AS "createdAt",
             ts_rank(to_tsvector('french', mc.content),
                     websearch_to_tsquery('french', ${query})) AS "similarity"
      FROM message_chunks mc
      JOIN messages m ON m.id = mc.message_id
      JOIN conversations c ON c.id = m.conversation_id
      WHERE ${scope}
        AND to_tsvector('french', mc.content) @@ websearch_to_tsquery('french', ${query})
      ORDER BY "similarity" DESC
      LIMIT ${limit}
    `);
    return toHits(rows);
  }

  const vecLiteral = `[${queryEmbedding.join(",")}]`;
  const rows = await db.execute(sql`
    WITH q AS (
      SELECT websearch_to_tsquery('french', ${query}) AS tsq, ${vecLiteral}::vector AS vec
    ),
    -- Même méthode que rag/search.ts : distance exacte, fusion par rang.
    scoped AS MATERIALIZED (
      SELECT mc.id, 1 - (mc.embedding <=> (SELECT vec FROM q)) AS sim
      FROM message_chunks mc
      JOIN messages m ON m.id = mc.message_id
      JOIN conversations c ON c.id = m.conversation_id
      WHERE ${scope} AND mc.embedding IS NOT NULL
        AND NOT ${isStaleEmbedding(sql`mc.embedding_model`)}
    ),
    vec AS (
      SELECT id, row_number() OVER (ORDER BY sim DESC, id) AS rnk
      FROM scoped ORDER BY rnk LIMIT ${candidates}
    ),
    kw AS (
      SELECT mc.id, row_number() OVER (
        ORDER BY ts_rank(to_tsvector('french', mc.content), (SELECT tsq FROM q)) DESC, mc.id
      ) AS rnk
      FROM message_chunks mc
      JOIN messages m ON m.id = mc.message_id
      JOIN conversations c ON c.id = m.conversation_id
      WHERE ${scope} AND to_tsvector('french', mc.content) @@ (SELECT tsq FROM q)
      ORDER BY rnk
      LIMIT ${candidates}
    )
    SELECT c.id AS "conversationId", c.title AS "conversationTitle",
           m.role AS "role", mc.content AS "content", m.created_at AS "createdAt",
           COALESCE(s.sim, 0) AS "similarity"
    FROM vec v
    FULL JOIN kw k ON k.id = v.id
    JOIN message_chunks mc ON mc.id = COALESCE(v.id, k.id)
    JOIN messages m ON m.id = mc.message_id
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN scoped s ON s.id = mc.id
    ORDER BY COALESCE(1.0 / (${RRF_K}::int + v.rnk), 0)
           + COALESCE(1.0 / (${RRF_K}::int + k.rnk), 0) DESC, mc.id
    LIMIT ${limit}
  `);
  return toHits(rows);
}

/**
 * Indexe le contenu d'un message dans message_chunks pour le RAG conversations.
 * Best-effort : sans backend d'embedding, on saute silencieusement (le RAG
 * documents a la même contrainte). Ne lève jamais — l'indexation ne doit pas
 * faire échouer l'enregistrement d'un message.
 */
export async function indexMessageForProject(
  userId: string,
  messageId: string,
  content: string
): Promise<void> {
  const chunks = chunkText(content);
  if (chunks.length === 0) return;
  try {
    const embeddings = await embedTexts(userId, chunks);
    await db.insert(messageChunks).values(
      chunks.map((c, i) => ({
        messageId,
        chunkIndex: i,
        content: c,
        embedding: embeddings[i],
        embeddingModel: embeddingModelId(),
      }))
    );
  } catch (err) {
    if (err instanceof NoEmbeddingProviderError) return;
    // Autres erreurs (réseau, quota embeddings…) : on n'interrompt pas le chat.
  }
}

/**
 * Recalcule les vecteurs des conversations de l'utilisateur après un changement
 * de modèle d'embedding. Le texte des chunks ne change pas : seuls les vecteurs
 * sont remplacés, par lots, donc une panne en cours de route garde l'acquis.
 */
export async function reindexUserMessages(
  userId: string,
  { onlyStale }: { onlyStale: boolean }
): Promise<boolean> {
  const chunks = await db
    .select({ id: messageChunks.id, content: messageChunks.content })
    .from(messageChunks)
    .innerJoin(messages, eq(messages.id, messageChunks.messageId))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(conversations.userId, userId),
        onlyStale ? isStaleEmbedding(messageChunks.embeddingModel) : undefined
      )
    );

  const BATCH = 64;
  try {
    for (let i = 0; i < chunks.length; i += BATCH) {
      const batch = chunks.slice(i, i + BATCH);
      const embeddings = await embedTexts(
        userId,
        batch.map((c) => c.content)
      );
      await db.transaction(async (tx) => {
        for (const [j, c] of batch.entries()) {
          await tx
            .update(messageChunks)
            .set({ embedding: embeddings[j], embeddingModel: embeddingModelId() })
            .where(eq(messageChunks.id, c.id));
        }
      });
    }
    return true;
  } catch {
    return false;
  }
}
