import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { modelSettings, providerKeys, type ModelSetting } from "@/db/schema";
import { MODEL_CATALOG } from "@/lib/providers/models";
import { fetchLiveModels, isChatModel } from "@/lib/providers/live-catalog";
import type { ProviderType } from "@/lib/providers/catalog";

// Hors d'un fichier "use server" : une fonction qui reçoit un userId y serait
// appelable depuis le navigateur avec l'id de n'importe qui.

/**
 * Liste les modèles activés (ajoutés) pour l'utilisateur courant.
 * Auto-seed à la première visite mais UNIQUEMENT pour les providers
 * dont l'utilisateur a déjà configuré une clé active — sinon on
 * polluait la liste avec Mistral / Anthropic / OpenAI alors que
 * l'utilisateur n'avait qu'OpenRouter.
 */
export async function listEnabledModels(
  userId: string
): Promise<ModelSetting[]> {
  const rows = await db
    .select()
    .from(modelSettings)
    .where(
      and(eq(modelSettings.userId, userId), eq(modelSettings.enabled, true))
    );

  if (rows.length > 0) return rows;

  // Récupère les providers réellement connectés pour ne pas seed des
  // modèles d'un type non utilisable (clé absente).
  const activeKeys = await db
    .select()
    .from(providerKeys)
    .where(
      and(eq(providerKeys.userId, userId), eq(providerKeys.isActive, true))
    );
  const activeTypes = new Set<ProviderType>(activeKeys.map((k) => k.type));
  if (activeTypes.size === 0) return [];

  const seed: Array<{
    userId: string;
    providerType: string;
    modelId: string;
    label: string;
    hint: string | null;
    enabled: boolean;
  }> = [];
  for (const [type, models] of Object.entries(MODEL_CATALOG) as [
    ProviderType,
    typeof MODEL_CATALOG[ProviderType],
  ][]) {
    if (!activeTypes.has(type)) continue;
    // Endpoint compatible : ses vrais modèles, pas notre catalogue. S'il est
    // injoignable on ne sème rien, la prochaine visite réessaiera.
    const compatKey =
      type === "openai_compatible" && activeKeys.find((k) => k.type === type);
    const seedModels = compatKey
      ? (await fetchLiveModels(compatKey).catch(() => []))
          .filter((m) => isChatModel(m.id))
          .slice(0, 20)
      : models;
    for (const m of seedModels) {
      seed.push({
        userId,
        providerType: type,
        modelId: m.id,
        label: m.label,
        hint: m.hint ?? null,
        enabled: true,
      });
    }
  }
  if (seed.length > 0) {
    await db
      .insert(modelSettings)
      .values(seed)
      .onConflictDoNothing();
  }

  return await db
    .select()
    .from(modelSettings)
    .where(
      and(eq(modelSettings.userId, userId), eq(modelSettings.enabled, true))
    );
}

/**
 * Renvoie un Set "providerType:modelId" des modèles activés — format
 * pratique pour filtrer un picker O(1).
 */
export async function getEnabledModelKeys(
  userId: string
): Promise<Set<string>> {
  const rows = await listEnabledModels(userId);
  return new Set(rows.map((r) => `${r.providerType}:${r.modelId}`));
}
