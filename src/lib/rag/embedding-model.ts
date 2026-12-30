// Sans dépendance : l'image `migrate` s'en sert aussi (scripts/migrate-schema.ts).
export const MISTRAL_EMBEDDING_MODEL = "mistral-embed";
// 1024 dimensions, comme EMBEDDING_DIM : un défaut plus court ferait échouer
// toute l'indexation.
const DEFAULT_SELFHOSTED_MODEL = "bge-m3";

/** Vrai si un backend d'embedding souverain (self-hosté) est configuré. */
export function selfHostedBaseUrl(): string | undefined {
  return process.env.LOUIS_EMBEDDING_BASE_URL?.trim() || undefined;
}

/** Modèle d'embedding en vigueur, enregistré avec chaque chunk indexé. */
export function embeddingModelId(): string {
  return selfHostedBaseUrl()
    ? process.env.LOUIS_EMBEDDING_MODEL?.trim() || DEFAULT_SELFHOSTED_MODEL
    : MISTRAL_EMBEDDING_MODEL;
}
