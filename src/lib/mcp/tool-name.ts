import { createHash } from "node:crypto";

/**
 * Met un nom MCP en snake_case minuscule : les noms MCP autorisent les points,
 * l'AI SDK non. « Do.Thing » et « do thing » convergent, puis sont dédupliqués.
 */
function slugify(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "tool"
  );
}

/**
 * Nom transmis au fournisseur : OpenAI refuse toute la requête au-delà de 64
 * caractères. Le raccourci ne dépend que du nom complet. L'appliquer aussi aux
 * noms enregistrés (LOUIS_APPROVAL_TOOLS, liste d'outils d'un agent) suffit
 * donc à les faire correspondre : sans cela, l'approbation serait contournée.
 */
export function capToolName(full: string): string {
  if (full.length <= 64) return full;
  const hash = createHash("sha256").update(full).digest("hex").slice(0, 8);
  return `${full.slice(0, 24)}_${hash}_${full.slice(-30)}`;
}

/** `mcp__<serveur>__<outil>`, unique parmi `taken`, 64 caractères au plus. */
export function mcpToolName(
  server: string,
  toolName: string,
  taken: object
): string {
  const full = `mcp__${slugify(server)}__${slugify(toolName)}`;
  let name = capToolName(full);
  for (let n = 2; name in taken; n++) name = capToolName(`${full}_${n}`);
  return name;
}
