export interface ParsedError {
  /** Clé du sous-namespace `errors` (titre/description/hint résolus chez le consommateur). */
  key: string;
  hintHref?: string;
  /** Message brut du provider, utilisé comme description pour le cas générique. */
  rawMessage?: string;
}

/** Erreur levée par le transport du chat quand /api/chat répond 401. */
export const SESSION_EXPIRED = "session_expired";

/** Erreur levée par le transport du chat quand Louis lui-même répond 429. */
export const TOO_MANY_MESSAGES = "too_many_messages";

// Erreurs émises par Louis : à reconnaître AVANT les expressions régulières,
// qui les attribueraient au fournisseur.
const LOUIS_ERRORS: Record<string, ParsedError> = {
  quota_exceeded: { key: "quotaExceeded" },
  [SESSION_EXPIRED]: { key: "sessionExpired", hintHref: "/login" },
  [TOO_MANY_MESSAGES]: { key: "tooManyMessages" },
};

function louisErrorCode(msg: string): string {
  try {
    return String((JSON.parse(msg) as { error?: unknown } | null)?.error);
  } catch {
    return msg;
  }
}

/**
 * Mappe les erreurs courantes AI SDK / provider vers une clé i18n
 * actionnable. Fallback générique si pattern non reconnu.
 *
 * Codes Mistral récurrents :
 * - 3505 service_tier_capacity_exceeded
 * - 429 rate_limit_exceeded
 *
 * Codes OpenAI / Anthropic :
 * - 401 invalid_api_key
 * - 429 rate_limit_exceeded
 * - 529 overloaded
 *
 * Les codes sont cherchés en mots entiers : « 14012 tokens » n'est pas un 401.
 */
export function parseError(err: Error): ParsedError {
  const msg = err.message || "";

  const own = LOUIS_ERRORS[louisErrorCode(msg)];
  if (own) return own;

  // Mistral capacity / rate limit
  if (
    /service.?tier.?capacity/i.test(msg) ||
    /\b3505\b/.test(msg)
  ) {
    return { key: "saturated", hintHref: "/settings/providers" };
  }

  // Rate limit générique
  if (/rate.?limit|\b429\b/i.test(msg) || /quota/i.test(msg)) {
    return { key: "rateLimit", hintHref: "/settings/providers" };
  }

  // Clé invalide
  if (/api.?key|\b401\b|unauthor/i.test(msg)) {
    return { key: "invalidKey", hintHref: "/settings/providers" };
  }

  // Modèle introuvable / non-supporté
  if (/model.?not.?found|invalid.?model/i.test(msg)) {
    return { key: "modelNotFound" };
  }

  // Overload (Anthropic 529)
  if (/overload|\b529\b/i.test(msg)) {
    return { key: "overload" };
  }

  // No output (stream vide)
  if (/no.?output.?generated/i.test(msg)) {
    return { key: "noOutput" };
  }

  // OpenAI Responses API : mismatch entre function_call et function_call_output
  // dans l'historique envoyé. Le tour précédent a été interrompu pendant
  // un tool call ou la sérialisation des messages a perdu un function_call.
  if (/No tool call found for function call output/i.test(msg)) {
    return { key: "incoherentHistory", hintHref: "/chat" };
  }

  // Erreur générique OpenRouter (le provider downstream a échoué sans
  // détail spécifique). On reste explicite sur le diagnostic.
  if (/Provider returned error/i.test(msg)) {
    return { key: "providerRefused", hintHref: "/settings/models" };
  }

  // Network / timeout côté client.
  if (/network|fetch failed|failed to fetch|ECONNRESET|ETIMEDOUT|timeout/i.test(msg)) {
    return { key: "network" };
  }

  // Fallback générique
  return { key: "generic", rawMessage: msg || undefined };
}
