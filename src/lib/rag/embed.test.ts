import { afterEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIM } from "@/db/schema/document-chunks";

const select = vi.hoisted(() =>
  vi.fn(() => ({
    from: () => ({ where: () => ({ limit: async () => [] }) }),
  }))
);
vi.mock("@/db", () => ({ db: { select } }));

import { embeddingModelId, hasEmbeddingBackend } from "./embed";

afterEach(() => vi.unstubAllEnvs());

describe("backend d'embedding", () => {
  it("un endpoint local suffit, sans clé Mistral", async () => {
    vi.stubEnv("LOUIS_EMBEDDING_BASE_URL", "http://host.docker.internal:11434/v1");
    await expect(hasEmbeddingBackend("u1")).resolves.toBe(true);
    expect(select).not.toHaveBeenCalled();
  });

  it("sans endpoint ni clé Mistral, rien n'est disponible", async () => {
    vi.stubEnv("LOUIS_EMBEDDING_BASE_URL", "");
    await expect(hasEmbeddingBackend("u1")).resolves.toBe(false);
  });

  it("le modèle local par défaut a la dimension attendue par la base", () => {
    vi.stubEnv("LOUIS_EMBEDDING_BASE_URL", "http://localhost:11434/v1");
    vi.stubEnv("LOUIS_EMBEDDING_MODEL", "");
    // bge-m3 : 1024 dimensions.
    expect(embeddingModelId()).toBe("bge-m3");
    expect(EMBEDDING_DIM).toBe(1024);
  });
});
