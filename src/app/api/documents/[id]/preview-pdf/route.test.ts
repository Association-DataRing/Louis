import { expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/projects/access", () => ({ userCanAccessDocument: async () => true }));
vi.mock("@/lib/storage", () => ({ getObjectBytes: async () => new Uint8Array([1]) }));
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ filename: "Prêt 10000€.xlsx", previewStorageKey: "k" }],
        }),
      }),
    }),
  },
}));

import { GET } from "./route";

it("sert l'aperçu d'un fichier dont le nom sort du latin-1", async () => {
  const res = await GET(new Request("http://x"), { params: Promise.resolve({ id: "1" }) });
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Disposition")).toContain("Pr%C3%AAt%2010000%E2%82%AC.pdf");
});
