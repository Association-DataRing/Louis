import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderKey } from "@/db/schema";

vi.mock("@/lib/crypto", () => ({
  tryDecrypt: () => ({ ok: true, value: "cle-test" }),
}));

import { resolveDefaultModel } from "./live-catalog";

const compat = {
  type: "openai_compatible",
  baseUrl: "http://localhost:11434/v1/",
} as ProviderKey;

function serve(ids: string[]) {
  const mock = vi.fn<typeof fetch>(async () =>
    Response.json({ data: ids.map((id) => ({ id })) })
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => vi.unstubAllGlobals());

describe("resolveDefaultModel", () => {
  it("prend le premier modèle de chat servi par l'endpoint", async () => {
    const mock = serve(["nomic-embed-text:latest", "bge-m3", "qwen3:8b"]);
    await expect(resolveDefaultModel(compat)).resolves.toBe("qwen3:8b");
    expect(mock.mock.calls[0][0]).toBe("http://localhost:11434/v1/models");
  });

  it("échoue avec un message clair sans modèle de chat", async () => {
    serve(["nomic-embed-text"]);
    await expect(resolveDefaultModel(compat)).rejects.toThrow(/aucun modèle/);
  });

  it("n'appelle pas le réseau quand le défaut est connu", async () => {
    const mock = serve([]);
    await expect(
      resolveDefaultModel({ type: "mistral" } as ProviderKey)
    ).resolves.toBe("mistral-small-latest");
    expect(mock).not.toHaveBeenCalled();
  });
});
