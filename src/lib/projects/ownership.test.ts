import { describe, expect, it } from "vitest";
import { findSharedHoldings } from "./ownership";

const folder = (id: string, userId: string, parentFolderId: string | null = null) => ({
  id,
  name: `dossier ${id}`,
  userId,
  parentFolderId,
});

describe("findSharedHoldings", () => {
  it("ne retient rien de ce qui est resté personnel", () => {
    const held = findSharedHoldings("ana", {
      projects: [{ id: "p", name: "Perso", userId: "ana", folderId: "f" }],
      sharedProjectIds: [],
      folders: [folder("f", "ana")],
      documents: [
        { id: "d", folderId: "f" },
        { id: "racine", folderId: null },
      ],
      conversations: [
        { id: "c", projectId: "p" },
        { id: "libre", projectId: null },
      ],
    });
    expect(held).toEqual({
      projects: [],
      returned: [],
      folderIds: [],
      detachedFolderIds: [],
      documents: [],
      conversations: [],
    });
  });

  it("donne à l'héritier ses projets partagés, leur arbre et leur contenu", () => {
    const held = findSharedHoldings("ana", {
      projects: [
        { id: "p", name: "Dupont", userId: "ana", folderId: "f" },
        { id: "q", name: "Projet de Bob", userId: "bob", folderId: null },
      ],
      sharedProjectIds: ["p", "q"],
      folders: [
        folder("clients", "ana"),
        folder("f", "ana", "clients"),
        folder("sous", "ana", "f"),
      ],
      documents: [
        { id: "piece", folderId: "sous" },
        { id: "perso", folderId: "clients" },
      ],
      conversations: [{ id: "c", projectId: "p" }],
    });
    expect(held.projects).toEqual([{ id: "p", name: "Dupont" }]);
    expect(held.returned).toEqual([]);
    expect(held.folderIds.sort()).toEqual(["f", "sous"]);
    // « clients » part avec le compte et emporterait le dossier du projet.
    expect(held.detachedFolderIds).toEqual(["f"]);
    expect(held.documents).toEqual([{ id: "piece", to: null }]);
    expect(held.conversations).toEqual([{ id: "c", to: null }]);
  });

  it("rend au propriétaire d'un projet tiers ce qui s'y trouve", () => {
    const held = findSharedHoldings("ana", {
      projects: [
        { id: "p", name: "Dupont", userId: "ana", folderId: null },
        { id: "q", name: "Martin", userId: "bob", folderId: "racine" },
      ],
      sharedProjectIds: ["p", "q"],
      folders: [folder("racine", "bob"), folder("sous", "bob", "racine")],
      documents: [{ id: "piece", folderId: "sous" }],
      conversations: [{ id: "c", projectId: "q" }],
    });
    expect(held.returned).toEqual([{ name: "Martin", ownerId: "bob" }]);
    expect(held.documents).toEqual([{ id: "piece", to: "bob" }]);
    expect(held.conversations).toEqual([{ id: "c", to: "bob" }]);
  });
});
