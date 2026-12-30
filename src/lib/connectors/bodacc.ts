import { odsSearch, odsText } from "./opendatasoft";
import { runTool, toolOk, type ToolResult } from "@/lib/tools/result";

const BODACC_BASE = "https://bodacc-datadila.opendatasoft.com";
const DATASET_ID = "annonces-commerciales";

export type BodaccHit = {
  id: string;
  type: string;
  commercant: string;
  date: string;
  tribunal: string;
  registre: string;
  ville: string;
  url: string;
};

type BodaccRecord = Omit<Record<string, string | undefined>, "registre"> & {
  registre?: string[];
};

/** Codes réels du champ `familleavis` (les libellés sont au pluriel). */
export const BODACC_FAMILLES = [
  "creation",
  "immatriculation",
  "modification",
  "radiation",
  "vente",
  "collective",
  "conciliation",
  "retablissement_professionnel",
  "dpc",
] as const;

export async function bodaccSearch(
  query: string,
  opts?: {
    departement?: string;
    famille?: (typeof BODACC_FAMILLES)[number];
    date_start?: string;
    date_end?: string;
  }
): Promise<
  ToolResult<{ query: string; hits: BodaccHit[]; total: number; note?: string }>
> {
  return runTool(async () => {
    const filters: string[] = [];
    if (opts?.date_start) filters.push(`dateparution >= ${odsText(opts.date_start)}`);
    if (opts?.date_end) filters.push(`dateparution <= ${odsText(opts.date_end)}`);
    if (opts?.departement) filters.push(`numerodepartement = ${odsText(opts.departement)}`);
    if (opts?.famille) filters.push(`familleavis = ${odsText(opts.famille)}`);

    const search = (match: string) =>
      odsSearch(
        BODACC_BASE,
        DATASET_ID,
        {
          where: [match, ...filters].join(" AND "),
          orderBy: "dateparution desc",
          limit: 5,
        },
        "BODACC"
      );

    // SIREN, ou SIRET dont les 9 premiers chiffres sont le SIREN.
    const siren = query.replace(/[\s.]/g, "").match(/^(\d{9})(\d{5})?$/)?.[1];
    let r = await search(
      siren
        ? `search(registre, ${odsText(siren)})`
        : `search(commercant, ${odsText(query)})`
    );
    let note: string | undefined;
    if (!siren && r.ok && r.data.total_count === 0) {
      r = await search(`search(${odsText(query)})`);
      if (r.ok && r.data.total_count > 0) {
        note =
          "Aucune annonce au nom de ce commerçant. Ces annonces contiennent les termes ailleurs dans leur texte et peuvent concerner une autre entreprise : vérifiez le nom et le SIREN.";
      }
    }

    if (!r.ok) return r;

    const hits: BodaccHit[] = (r.data.results ?? []).slice(0, 5).map((raw) => {
      const rec = raw as BodaccRecord;
      return {
        id: `BODACC-${rec.numeroannonce || ""}`,
        type: rec.familleavis_lib || rec.typeavis_lib || "Annonce",
        commercant: rec.commercant || "N/A",
        date: rec.dateparution || "",
        tribunal: rec.tribunal || "",
        registre: rec.registre?.join(", ") ?? "",
        ville: `${rec.cp || ""} ${rec.ville || ""}`.trim(),
        url: rec.url_complete || "https://www.bodacc.fr/pages/annonces-commerciales/",
      };
    });

    return toolOk({
      query,
      hits,
      total: r.data.total_count ?? 0,
      ...(note ? { note } : {}),
    });
  });
}
