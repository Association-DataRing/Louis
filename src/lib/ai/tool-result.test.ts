import { describe, it, expect } from "vitest";
import {
  unwrapToolResult,
  toolResultOk,
  documentArtifactsFromToolResult,
} from "./tool-result";

const DOC = { document_id: "doc1", filename: "acte.docx", format: "docx" };

describe("unwrapToolResult", () => {
  it("dépile l'enveloppe AI SDK json + ToolResult", () => {
    expect(
      unwrapToolResult({ type: "json", value: { ok: true, data: DOC } })
    ).toEqual(DOC);
  });
  it("dépile une enveloppe ToolResult brute", () => {
    expect(unwrapToolResult({ ok: true, data: DOC })).toEqual(DOC);
  });
  it("parse une string JSON", () => {
    expect(unwrapToolResult(JSON.stringify({ ok: true, data: DOC }))).toEqual(
      DOC
    );
  });
  it("retourne null sur ok:false", () => {
    expect(unwrapToolResult({ ok: false, error: "x" })).toBeNull();
  });
  it("retourne l'objet déjà dépouillé (sans enveloppe ok/data)", () => {
    expect(unwrapToolResult(DOC)).toEqual(DOC);
  });
  it("retourne null sur null / primitive", () => {
    expect(unwrapToolResult(null)).toBeNull();
    expect(unwrapToolResult(42)).toBeNull();
  });
});

describe("toolResultOk (préserve ok:false)", () => {
  it("lit ok sur enveloppe json", () => {
    expect(toolResultOk({ type: "json", value: { ok: true, data: DOC } })).toEqual(
      { ok: true, error: undefined }
    );
  });
  it("lit l'échec + error", () => {
    expect(
      toolResultOk({ type: "json", value: { ok: false, error: "boom" } })
    ).toEqual({ ok: false, error: "boom" });
  });
  it("ok:false par défaut sur sortie malformée", () => {
    expect(toolResultOk(null)).toEqual({ ok: false, error: undefined });
    expect(toolResultOk("pas du json")).toEqual({ ok: false, error: undefined });
  });
});

describe("documentArtifactsFromToolResult", () => {
  it("extrait l'artefact d'un generate_document (enveloppe json)", () => {
    expect(
      documentArtifactsFromToolResult("generate_document", {
        type: "json",
        value: { ok: true, data: DOC },
      })
    ).toEqual([
      {
        documentId: "doc1",
        filename: "acte.docx",
        format: "docx",
        kind: "generated",
      },
    ]);
  });
  it("extrait l'artefact d'un edit_document (enveloppe brute)", () => {
    expect(
      documentArtifactsFromToolResult("edit_document", {
        ok: true,
        data: { document_id: "d2", filename: "v2.docx", format: "docx" },
      })
    ).toEqual([
      {
        documentId: "d2",
        filename: "v2.docx",
        format: "docx",
        kind: "edited",
      },
    ]);
  });
  it("normalise un format inconnu vers docx", () => {
    expect(
      documentArtifactsFromToolResult("generate_document", {
        ok: true,
        data: { document_id: "d3", filename: "x", format: undefined },
      })[0]?.format
    ).toBe("docx");
  });
  it("ne retourne rien sur ok:false", () => {
    expect(
      documentArtifactsFromToolResult("generate_document", {
        ok: false,
        error: "gotenberg ko",
      })
    ).toEqual([]);
  });
  it("ne retourne rien pour un outil non-effectif", () => {
    expect(
      documentArtifactsFromToolResult("legifrance_search", {
        ok: true,
        data: DOC,
      })
    ).toEqual([]);
  });
  it("ne retourne rien si document_id ou filename manquent", () => {
    expect(
      documentArtifactsFromToolResult("generate_document", {
        ok: true,
        data: { filename: "x.docx" },
      })
    ).toEqual([]);
    expect(
      documentArtifactsFromToolResult("generate_document", {
        ok: true,
        data: { document_id: "d" },
      })
    ).toEqual([]);
  });
  it("extrait tous les fichiers d'un run_code", () => {
    expect(
      documentArtifactsFromToolResult("run_code", {
        type: "json",
        value: {
          ok: true,
          data: {
            files: [
              { document_id: "a", filename: "calcul.xlsx", format: "xlsx" },
              { filename: "sans-id.pdf" },
              { document_id: "b", filename: "courbe.png", format: "png" },
            ],
          },
        },
      }).map((a) => [a.documentId, a.format, a.kind])
    ).toEqual([
      ["a", "xlsx", "generated"],
      ["b", "png", "generated"],
    ]);
    expect(
      documentArtifactsFromToolResult("run_code", { ok: true, data: {} })
    ).toEqual([]);
  });
});
