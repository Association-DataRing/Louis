import { expect, it, vi } from "vitest";

const deleteObject = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/storage", () => ({ deleteObject }));

import { deleteDocumentFiles } from "./document-files";

it("efface aussi l'original en clair d'un fichier chiffré après coup", async () => {
  await deleteDocumentFiles([
    { storageKey: "u/a.pdf.enc", previewStorageKey: null },
    { storageKey: "u/b.docx", previewStorageKey: "u/b.pdf" },
  ]);
  expect(deleteObject.mock.calls.flat()).toEqual([
    "u/a.pdf.enc",
    "u/a.pdf",
    "u/b.docx",
    "u/b.pdf",
  ]);
});
