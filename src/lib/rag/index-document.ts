import { and, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { documents, documentChunks } from "@/db/schema";
import { chunkText } from "./chunk";
import {
  embeddingModelId,
  embedTexts,
  NoEmbeddingProviderError,
} from "./embed";
import { decryptDocumentText } from "@/lib/document-crypto";

export type ReindexResult =
  | { ok: true; chunks: number }
  | {
      ok: false;
      reason: "not_found" | "no_text" | "no_mistral_key" | "error";
      message?: string;
    };

/** Condition SQL « aucune version plus récente dans la famille ». */
export function isLatestVersion(): SQL {
  return sql`not exists (
    select 1 from documents newer
    where coalesce(newer.parent_document_id, newer.id) = coalesce(${documents.parentDocumentId}, ${documents.id})
      and newer.version > ${documents.version}
  )`;
}

/**
 * (Ré)indexe la dernière version d'un document : recalcule chunks +
 * embeddings, puis remplace l'index existant, le sien et celui des versions
 * antérieures, pour que la recherche ne cite plus un texte dépassé. En cas
 * d'échec, l'index en place ne bouge pas. Best-effort : l'absence de backend
 * d'embedding est signalée explicitement (`no_mistral_key`) pour alimenter l'UI de
 * transparence RAG. Vérifie la propriété (userId) avant toute opération.
 */
export async function reindexDocument(
  userId: string,
  documentId: string
): Promise<ReindexResult> {
  const [doc] = await db
    .select({
      version: documents.version,
      parentDocumentId: documents.parentDocumentId,
      extractedText: documents.extractedText,
      encDek: documents.encDek,
      encExtractedText: documents.encExtractedText,
      extractedTextNonce: documents.extractedTextNonce,
    })
    .from(documents)
    .where(
      and(
        eq(documents.id, documentId),
        eq(documents.userId, userId),
        isLatestVersion()
      )
    )
    .limit(1);
  if (!doc) return { ok: false, reason: "not_found" };
  const plainText = await decryptDocumentText(doc);
  if (!plainText) return { ok: false, reason: "no_text" };

  const chunks = chunkText(plainText);
  if (chunks.length === 0) return { ok: false, reason: "no_text" };

  try {
    const embeddings = await embedTexts(userId, chunks);
    const rootId = doc.parentDocumentId ?? documentId;
    await db.transaction(async (tx) => {
      await tx.delete(documentChunks).where(
        inArray(
          documentChunks.documentId,
          tx
            .select({ id: documents.id })
            .from(documents)
            .where(
              or(
                eq(documents.id, documentId),
                and(
                  or(
                    eq(documents.id, rootId),
                    eq(documents.parentDocumentId, rootId)
                  ),
                  lt(documents.version, doc.version)
                )
              )
            )
        )
      );
      await tx.insert(documentChunks).values(
        chunks.map((content, i) => ({
          documentId,
          chunkIndex: i,
          content,
          embedding: embeddings[i],
          embeddingModel: embeddingModelId(),
        }))
      );
    });
  } catch (err) {
    if (err instanceof NoEmbeddingProviderError) {
      return { ok: false, reason: "no_mistral_key" };
    }
    return {
      ok: false,
      reason: "error",
      message: err instanceof Error ? err.message : "embedding_failed",
    };
  }
  return { ok: true, chunks: chunks.length };
}
