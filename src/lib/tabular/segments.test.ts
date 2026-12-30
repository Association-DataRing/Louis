import { describe, expect, it } from "vitest";
import { readInSegments, splitSegments } from "./segments";

const col = (id: string) => ({ id, label: id, prompt: id });

describe("lecture d'un long document", () => {
  it("garde un document court d'un seul tenant", () => {
    expect(splitSegments("abc", 80_000)).toEqual(["abc"]);
    expect(splitSegments("", 80_000)).toEqual([""]);
  });

  it("ne perd aucun passage, même à cheval sur une coupe", () => {
    const text = `${"x".repeat(79_990)}CLAUSE DE NON-CONCURRENCE${"y".repeat(90_000)}FIN`;
    const parts = splitSegments(text, 80_000);
    expect(parts.some((p) => p.includes("CLAUSE DE NON-CONCURRENCE"))).toBe(true);
    expect(parts.at(-1)!.endsWith("FIN")).toBe(true);
    expect(parts.every((p) => p.length <= 80_000)).toBe(true);
  });

  it("cherche plus loin les seules colonnes sans réponse, puis s'arrête", async () => {
    const asked: string[][] = [];
    const answers = [
      { a: "2 ans", b: "Non spécifié." },
      { b: "Oui" },
      { b: "jamais lu" },
    ];
    const values = await readInSegments(
      ["1", "2", "3"],
      [col("a"), col("b")],
      async (_s, missing, part) => {
        asked.push(missing.map((c) => c.id));
        return answers[part - 1] as Record<string, string>;
      }
    );
    expect(values).toEqual({ a: "2 ans", b: "Oui" });
    expect(asked).toEqual([["a", "b"], ["b"]]);
  });
});
