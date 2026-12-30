import type { ReviewColumn } from "@/db/schema";

const OVERLAP = 1_000;

/** Découpe un texte en parties de `size` caractères qui se chevauchent. */
export function splitSegments(text: string, size: number): string[] {
  const out: string[] = [];
  // Une clause à cheval sur deux parties reste entière dans la suivante.
  const step = Math.max(size - OVERLAP, 1);
  for (let start = 0; ; start += step) {
    out.push(text.slice(start, start + size));
    if (start + size >= text.length) return out;
  }
}

function isAbsent(value: string | undefined): boolean {
  return !value?.trim() || /^\W*non sp[ée]cifi[ée]e?s?\W*$/i.test(value);
}

/**
 * Lit les parties dans l'ordre en ne demandant que les colonnes encore sans
 * réponse, et s'arrête dès que tout est trouvé : un document court coûte un
 * seul appel.
 */
export async function readInSegments(
  segments: string[],
  columns: ReviewColumn[],
  read: (
    segment: string,
    missing: ReviewColumn[],
    part: number
  ) => Promise<Record<string, string>>
): Promise<Record<string, string>> {
  const values: Record<string, string> = {};
  let missing = columns;
  for (let i = 0; i < segments.length && missing.length > 0; i++) {
    const found = await read(segments[i], missing, i + 1);
    for (const c of missing) values[c.id] = found[c.id] ?? "non spécifié";
    missing = missing.filter((c) => isAbsent(values[c.id]));
  }
  return values;
}
