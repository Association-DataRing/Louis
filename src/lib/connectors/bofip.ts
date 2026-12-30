import { odsSearch, odsText } from "./opendatasoft";
import { runTool, toolOk, type ToolResult } from "@/lib/tools/result";

const BOFIP_BASE = "https://data.economie.gouv.fr";
const DATASET_ID = "bofip-vigueur";
const EXCERPT_CHARS = 1_500;
const FULL_TEXT_CHARS = 60_000;

export type BofipHit = {
  /** Référence BOI, à citer. */
  id: string;
  title: string;
  /** Date de publication de la version en vigueur. */
  date: string;
  url: string;
  text: string;
  truncated: boolean;
};

type BofipRecord = {
  identifiant_juridique?: string;
  titre?: string;
  debut_de_validite?: string;
  permalien?: string;
  contenu?: string;
};

/**
 * Doctrine fiscale en vigueur : jeu de données ouvert du ministère. Légifrance
 * n'a pas le BOFIP (son fonds CIRC contient les circulaires).
 *
 * Une référence BOI rend le texte de cette publication ; sinon recherche plein
 * texte, avec le début de chaque publication.
 */
export async function bofipSearch(
  query: string
): Promise<ToolResult<{ query: string; hits: BofipHit[]; total: number }>> {
  return runTool(async () => {
    const ref = query.trim().match(/^BOI-[A-Z0-9-]+$/i)?.[0].toUpperCase();
    const r = await odsSearch(
      BOFIP_BASE,
      DATASET_ID,
      {
        where: ref
          ? `identifiant_juridique = ${odsText(ref)}`
          : // Un trait d'union (« plus-value ») fait échouer la recherche.
            `search(${odsText(query.replace(/-/g, " "))})`,
        limit: 5,
      },
      "BOFIP"
    );
    if (!r.ok) return r;

    const max = ref ? FULL_TEXT_CHARS : EXCERPT_CHARS;
    const hits: BofipHit[] = (r.data.results ?? []).map((raw) => {
      const row = raw as BofipRecord;
      const text = row.contenu ?? "";
      return {
        id: row.identifiant_juridique ?? "",
        title: row.titre ?? "",
        date: row.debut_de_validite ?? "",
        url: row.permalien ?? "https://bofip.impots.gouv.fr",
        text: text.slice(0, max),
        truncated: text.length > max,
      };
    });

    return toolOk({ query, hits, total: r.data.total_count ?? 0 });
  });
}
