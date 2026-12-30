import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  embedQuery,
  isStaleEmbedding,
  NoEmbeddingProviderError,
} from "./embed";

export type RagHit = {
  documentId: string;
  filename: string;
  chunkIndex: number;
  content: string;
  similarity: number;
};

/**
 * Fusion hybride par RANG (RRF) : le vecteur capte la proximité sémantique, le
 * mot-clé (FTS français) garantit le rappel des termes EXACTS qui dominent les
 * requêtes juridiques (n° d'article, n° de pourvoi, nom de partie). Additionner
 * les scores ne marche pas : ts_rank vaut environ 0,06 quand une similarité
 * vaut 0,4 et plus, donc un passage trouvé par mot-clé n'entrait jamais.
 * 60 est la constante habituelle de la méthode.
 */
export const RRF_K = 60;

/**
 * Construit la condition de périmètre documentaire.
 *  - Mode projet (`documentIds` fourni) : la liste d'IDs EST la frontière
 *    d'autorisation — elle est calculée côté appelant sur le périmètre du
 *    PROPRIÉTAIRE du projet (cf. getProjectScope). On ne filtre donc pas par
 *    `user_id`, sinon un collaborateur ne verrait pas les documents partagés.
 *  - Mode personnel (pas de `documentIds`) : périmètre = documents de l'user.
 * Une version remplacée est exclue même si la nouvelle n'est pas indexée : mieux
 * vaut ne rien citer que l'ancien texte d'une clause modifiée.
 */
function scopeClause(userId: string, documentIds?: string[]) {
  const ids = documentIds?.length
    ? sql.join(
        documentIds.map((id) => sql`${id}::uuid`),
        sql`, `
      )
    : null;
  const inScope = (table: SQL) =>
    ids ? sql`${table}.id IN (${ids})` : sql`${table}.user_id = ${userId}`;
  return sql`${inScope(sql`d`)} AND NOT EXISTS (
    SELECT 1 FROM documents newer
    WHERE COALESCE(newer.parent_document_id, newer.id) = COALESCE(d.parent_document_id, d.id)
      AND newer.version > d.version AND ${inScope(sql`newer`)}
  )`;
}

/**
 * Recherche HYBRIDE (vecteur + mot-clé) sur les documents de l'utilisateur.
 * Récupère 3×limit candidats par voie, puis fusionne les rangs. Dégrade en recherche mot-clé pure quand
 * aucun backend d'embedding n'est disponible (déploiement air-gapped sans
 * Mistral/endpoint local) — la recherche reste fonctionnelle.
 */
export async function ragSearch(
  userId: string,
  query: string,
  options?: { documentIds?: string[]; limit?: number }
): Promise<RagHit[]> {
  const limit = options?.limit ?? 6;
  const candidates = limit * 3;
  const scope = scopeClause(userId, options?.documentIds);

  let queryEmbedding: number[] | null = null;
  try {
    queryEmbedding = await embedQuery(userId, query);
  } catch (err) {
    // Dégradation gracieuse : pas d'embedding → on bascule en mot-clé pur
    // plutôt que de ne rien retourner.
    if (!(err instanceof NoEmbeddingProviderError)) throw err;
  }

  if (!queryEmbedding) {
    const rows = await db.execute(sql`
      SELECT dc.document_id AS "documentId", d.filename AS "filename",
             dc.chunk_index AS "chunkIndex", dc.content AS "content",
             ts_rank(to_tsvector('french', dc.content),
                     websearch_to_tsquery('french', ${query})) AS "similarity"
      FROM document_chunks dc
      JOIN documents d ON d.id = dc.document_id
      WHERE ${scope}
        AND to_tsvector('french', dc.content) @@ websearch_to_tsquery('french', ${query})
      ORDER BY "similarity" DESC
      LIMIT ${limit}
    `);
    return rows as unknown as RagHit[];
  }

  const vecLiteral = `[${queryEmbedding.join(",")}]`;
  const rows = await db.execute(sql`
    WITH q AS (
      SELECT websearch_to_tsquery('french', ${query}) AS tsq,
             ${vecLiteral}::vector AS vec
    ),
    -- ponytail: distance exacte sur tout le périmètre. L'index HNSW filtre
    -- après coup et rendait presque rien à qui possède peu de documents sur une
    -- instance partagée. Au-delà de ~100 000 passages par personne : pgvector
    -- 0.8 et hnsw.iterative_scan.
    scoped AS MATERIALIZED (
      SELECT dc.id, 1 - (dc.embedding <=> (SELECT vec FROM q)) AS sim
      FROM document_chunks dc
      JOIN documents d ON d.id = dc.document_id
      WHERE ${scope} AND dc.embedding IS NOT NULL
        AND NOT ${isStaleEmbedding(sql`dc.embedding_model`)}
    ),
    vec AS (
      SELECT id, row_number() OVER (ORDER BY sim DESC, id) AS rnk
      FROM scoped ORDER BY rnk LIMIT ${candidates}
    ),
    kw AS (
      SELECT dc.id, row_number() OVER (
        ORDER BY ts_rank(to_tsvector('french', dc.content), (SELECT tsq FROM q)) DESC, dc.id
      ) AS rnk
      FROM document_chunks dc
      JOIN documents d ON d.id = dc.document_id
      WHERE ${scope} AND to_tsvector('french', dc.content) @@ (SELECT tsq FROM q)
      ORDER BY rnk
      LIMIT ${candidates}
    )
    SELECT dc.document_id AS "documentId", d.filename AS "filename",
           dc.chunk_index AS "chunkIndex", dc.content AS "content",
           COALESCE(s.sim, 0) AS "similarity"
    FROM vec v
    FULL JOIN kw k ON k.id = v.id
    JOIN document_chunks dc ON dc.id = COALESCE(v.id, k.id)
    JOIN documents d ON d.id = dc.document_id
    LEFT JOIN scoped s ON s.id = dc.id
    ORDER BY COALESCE(1.0 / (${RRF_K}::int + v.rnk), 0)
           + COALESCE(1.0 / (${RRF_K}::int + k.rnk), 0) DESC, dc.id
    LIMIT ${limit}
  `);
  return rows as unknown as RagHit[];
}
