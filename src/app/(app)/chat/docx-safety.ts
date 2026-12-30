/**
 * docx-preview recopie telles quelles deux valeurs du fichier : le code d'un
 * symbole (`w:sym`), dans innerHTML, et la cible des liens. Un .docx piégé
 * exécuterait donc du script dans la session de l'utilisateur. On les nettoie
 * entre l'analyse et le rendu. Troisième voie, le HTML embarqué (`altChunk`) :
 * coupée par `renderAltChunks: false`.
 */
export function neutralizeDocx(doc: { parts?: unknown[] }): void {
  const seen = new Set<object>();
  const stack: unknown[] = [...(doc.parts ?? [])];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== "object" || value === null || seen.has(value)) continue;
    // Archive, XML source et octets : rien de tout cela n'est rendu.
    if (ArrayBuffer.isView(value) || "nodeType" in value) continue;
    seen.add(value);
    const node = value as Record<string, unknown>;
    if (node.type === "symbol" && !/^[0-9a-f]{1,6}$/i.test(String(node.char))) {
      node.char = "FFFD";
    }
    if (node.targetMode === "External" && !isSafeLink(node.target)) {
      node.target = "#";
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "_package") stack.push(child);
    }
  }
}

function isSafeLink(target: unknown): boolean {
  try {
    return ["http:", "https:", "mailto:", "tel:"].includes(
      new URL(String(target)).protocol
    );
  } catch {
    return false;
  }
}
