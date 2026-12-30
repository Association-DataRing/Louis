import { describe, expect, it } from "vitest";
import { docUrlTransform, linkifyDocMentions } from "./linkify-docs";

const docs = [{ id: "abc", filename: "contrat.docx" }];

describe("linkifyDocMentions", () => {
  it("rend une mention cliquable, mais pas dans du code", () => {
    expect(linkifyDocMentions("Voir contrat.docx ici.", docs)).toBe(
      "Voir [contrat.docx](louis-doc:abc) ici."
    );
    expect(linkifyDocMentions("Voir `contrat.docx` ici.", docs)).toBe(
      "Voir `contrat.docx` ici."
    );
    const fence = "```\ncontrat.docx\n```";
    expect(linkifyDocMentions(fence, docs)).toBe(fence);
    // Bloc encore ouvert pendant le flux.
    expect(linkifyDocMentions("```\ncontrat.docx", docs)).toBe(
      "```\ncontrat.docx"
    );
  });

  it("ouvre la version la plus récente quand deux portent le même nom", () => {
    expect(
      linkifyDocMentions("contrat.docx", [
        { id: "v2", filename: "contrat.docx" },
        { id: "v1", filename: "contrat.docx" },
      ])
    ).toBe("[contrat.docx](louis-doc:v2)");
  });
});

describe("docUrlTransform", () => {
  it("garde louis-doc: et filtre toujours les protocoles dangereux", () => {
    expect(docUrlTransform("louis-doc:abc")).toBe("louis-doc:abc");
    expect(docUrlTransform("https://exemple.fr")).toBe("https://exemple.fr");
    expect(docUrlTransform("javascript:alert(1)")).toBe("");
  });
});
