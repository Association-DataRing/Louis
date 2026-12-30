/**
 * Régénère src/lib/providers/openrouter-pricing.json depuis l'endpoint
 * public OpenRouter (aucune clé requise). Prix en USD par million de tokens,
 * clés = ids OpenRouter complets (`x-ai/grok-4.6`).
 *
 *   npm run pricing:sync
 */
import { writeFileSync } from "node:fs";

const res = await fetch("https://openrouter.ai/api/v1/models", {
  headers: { Accept: "application/json" },
});
if (!res.ok) throw new Error(`OpenRouter /models HTTP ${res.status}`);
const { data } = await res.json();

const out = {};
for (const m of data ?? []) {
  const input = Number(m.pricing?.prompt);
  const output = Number(m.pricing?.completion);
  // -1 = prix variable (openrouter/auto…) : compté tel quel, il créditerait le quota.
  if (!m.id || !(input >= 0) || !(output >= 0)) continue;
  // OpenRouter facture en $/token → $/M tokens, arrondi à 4 décimales.
  out[m.id] = {
    inputPerMillion: Math.round(input * 1e6 * 1e4) / 1e4,
    outputPerMillion: Math.round(output * 1e6 * 1e4) / 1e4,
  };
}

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(
  new URL("../src/lib/providers/openrouter-pricing.json", import.meta.url),
  JSON.stringify(sorted, null, 1) + "\n"
);
console.log(`${Object.keys(sorted).length} modèles OpenRouter écrits (${new Date().toISOString().slice(0, 10)}).`);
