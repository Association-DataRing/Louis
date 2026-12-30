import { expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));

import { buildChildrenMap, collectSubtree } from "./scope";

it("collectSubtree : tout le sous-arbre, et s'arrête sur une boucle de dossiers", () => {
  const tree = buildChildrenMap([
    { id: "a", parentFolderId: null },
    { id: "b", parentFolderId: "a" },
    { id: "c", parentFolderId: "b" },
    { id: "autre", parentFolderId: null },
  ]);
  expect(collectSubtree("a", tree).sort()).toEqual(["a", "b", "c"]);

  const loop = buildChildrenMap([
    { id: "a", parentFolderId: "b" },
    { id: "b", parentFolderId: "a" },
  ]);
  expect(collectSubtree("a", loop).sort()).toEqual(["a", "b"]);
});
