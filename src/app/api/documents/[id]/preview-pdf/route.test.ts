import { beforeEach, expect, it, vi } from "vitest";
import { encryptWithDek, generateDek, wrapDek } from "@/lib/crypto-envelope";

const h = vi.hoisted(() => ({
  doc: {} as Record<string, unknown>,
  blob: new Uint8Array([1]) as Uint8Array,
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/projects/access", () => ({ userCanAccessDocument: async () => true }));
vi.mock("@/lib/storage", () => ({ getObjectBytes: async () => h.blob }));
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [h.doc] }) }),
    }),
  },
}));

import { GET } from "./route";

const get = () =>
  GET(new Request("http://x"), { params: Promise.resolve({ id: "1" }) });

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", "cle-de-test-suffisamment-longue");
  h.doc = { filename: "Prêt 10000€.xlsx", previewStorageKey: "k" };
  h.blob = new Uint8Array([1]);
});

it("sert l'aperçu d'un fichier dont le nom sort du latin-1", async () => {
  const res = await get();
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Disposition")).toContain("Pr%C3%AAt%2010000%E2%82%AC.pdf");
});

it("déchiffre un aperçu chiffré, et sert tel quel un ancien aperçu en clair", async () => {
  const dek = await generateDek();
  const enc = await encryptWithDek(Buffer.from("%PDF-1.7"), dek);
  h.blob = enc.ciphertext;
  Object.assign(h.doc, { encDek: wrapDek(dek), previewNonce: enc.nonce });
  expect(await (await get()).text()).toBe("%PDF-1.7");

  h.blob = Buffer.from("%PDF-1.4");
  h.doc.previewNonce = null;
  expect(await (await get()).text()).toBe("%PDF-1.4");
});
