import { expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));

import { splitRemovedVersions } from "./document-versions";

const v = (version: number, userId = "a", folderId: string | null = null) => ({
  id: `v${version}`,
  userId,
  version,
  folderId,
  parentDocumentId: version === 1 ? null : "v1",
});
const removedBy = (family: ReturnType<typeof v>[], id: string) =>
  splitRemovedVersions(family, family.find((d) => d.id === id)!).removed.map(
    (d) => d.id
  );

it("supprime les versions antérieures, pas les suivantes", () => {
  expect(removedBy([v(1), v(2), v(3)], "v3")).toEqual(["v1", "v2", "v3"]);
  expect(removedBy([v(1), v(2), v(3)], "v2")).toEqual(["v1", "v2"]);
});

it("garde la version rangée dans un autre dossier et celle d'un collègue", () => {
  expect(removedBy([v(1), v(2), v(3, "a", "projet")], "v2")).toEqual(["v1", "v2"]);
  expect(removedBy([v(1), v(2, "b")], "v2")).toEqual(["v2"]);
});
