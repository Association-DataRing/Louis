import { NoObjectGeneratedError, type LanguageModel } from "ai";
import { db } from "@/db";
import { usageEvents } from "@/db/schema";
import type { UsageSource } from "@/db/schema/usage-events";
import { log } from "@/lib/log";

export type ModelUsage = {
  modelId: string;
  inputTokens?: number;
  outputTokens?: number;
};

/** Id du modèle réellement appelé (un override vide = modèle de la clé). */
export function modelIdOf(model: LanguageModel): string {
  return typeof model === "string" ? model : model.modelId;
}

/**
 * Inscrit une consommation, à imputer à la personne qui a déclenché l'appel.
 * Ne lève jamais : un échec d'écriture ne doit pas coûter sa réponse à
 * l'utilisateur.
 */
export async function recordUsage(
  userId: string,
  source: UsageSource,
  usage: ModelUsage | ModelUsage[]
): Promise<void> {
  const rows = [usage].flat().filter((u) => u.inputTokens || u.outputTokens);
  if (rows.length === 0) return;
  try {
    await db.insert(usageEvents).values(
      rows.map((u) => ({
        userId,
        source,
        modelId: u.modelId,
        inputTokens: u.inputTokens ?? 0,
        outputTokens: u.outputTokens ?? 0,
      }))
    );
  } catch (err) {
    log.error("usage", "Consommation non enregistrée", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Réponse reçue, donc facturée, mais inexploitable (JSON invalide) : le SDK lève
 * avant de rendre la consommation, qu'il joint à l'erreur.
 */
export async function recordFailedUsage(
  userId: string,
  source: UsageSource,
  model: LanguageModel,
  err: unknown
): Promise<void> {
  if (!NoObjectGeneratedError.isInstance(err) || !err.usage) return;
  await recordUsage(userId, source, { modelId: modelIdOf(model), ...err.usage });
}
