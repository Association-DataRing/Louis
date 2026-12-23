import { expect, it, vi } from "vitest";

const doc = vi.hoisted(() => ({ filename: "a", contentType: "" }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/projects/access", () => ({ userCanAccessDocument: async () => true }));
vi.mock("@/lib/document-crypto", () => ({ fetchDocumentBytes: async () => Buffer.from("x") }));
vi.mock("@/db", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [doc] }) }) }) },
}));

import { GET } from "./route";

it.each([
  ["application/pdf", "inline"],
  ["image/png", "inline"],
  ["text/html", "attachment"],
  ["text/html; charset=utf-8", "attachment"],
  ["text/xml", "attachment"],
])("%s est servi en %s", async (contentType, expected) => {
  doc.contentType = contentType;
  const res = await GET(new Request("http://x/api/documents/1/file"), {
    params: Promise.resolve({ id: "1" }),
  });
  expect(res.headers.get("Content-Disposition")).toMatch(new RegExp(`^${expected};`));
});
