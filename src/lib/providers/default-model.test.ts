import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { guardedFetch } from "@/lib/guarded-fetch";
import type { ProviderKey } from "@/db/schema";

vi.mock("@/lib/guarded-fetch", async (original) => {
  const { guardedFetch } = await original<typeof import("@/lib/guarded-fetch")>();
  return { guardedFetch: vi.fn(guardedFetch) };
});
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
  vi.mocked(guardedFetch).mockImplementation(mock);
  return mock;
}

afterEach(() => vi.mocked(guardedFetch).mockReset());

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

  it("refuse une adresse de métadonnées cloud", async () => {
    const mock = serve(["m"]);
    await expect(
      resolveDefaultModel({ ...compat, baseUrl: "http://169.254.169.254/v1" })
    ).rejects.toThrow(/interdit/);
    expect(mock).not.toHaveBeenCalled();
  });

  it("ne suit pas les redirections", async () => {
    const hits: string[] = [];
    const server = createServer((req, res) => {
      hits.push(req.url ?? "");
      if (req.url === "/interne") return res.end('{"data":[{"id":"m"}]}');
      res.writeHead(302, { Location: "/interne" }).end();
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(
        resolveDefaultModel({ ...compat, baseUrl: `http://127.0.0.1:${port}/v1` })
      ).rejects.toThrow();
      expect(hits).toEqual(["/v1/models"]);
    } finally {
      server.close();
    }
  });

  it("n'appelle pas le réseau quand le défaut est connu", async () => {
    const mock = serve([]);
    await expect(
      resolveDefaultModel({ type: "mistral" } as ProviderKey)
    ).resolves.toBe("mistral-small-latest");
    expect(mock).not.toHaveBeenCalled();
  });
});
