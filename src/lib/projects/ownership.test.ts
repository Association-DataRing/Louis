import { describe, expect, it } from "vitest";
import { findSharedHoldings } from "./ownership";

const folder = (id: string, userId: string, parentFolderId: string | null = null) => ({
  id,
  name: `dossier ${id}`,
  userId,
  parentFolderId,
});
const doc = (
  id: string,
  userId: string,
  folderId: string | null,
  parentDocumentId: string | null = null
) => ({ id, userId, folderId, parentDocumentId });

const empty = { projects: [], sharedProjectIds: [], folders: [], documents: [] };

describe("findSharedHoldings", () => {
  it("ne retient rien de ce qui est resté personnel", () => {
    const held = findSharedHoldings("ana", {
      projects: [{ id: "p", name: "Perso", userId: "ana", folderId: "f" }],
      sharedProjectIds: [],
      folders: [folder("f", "ana")],
      documents: [doc("d", "ana", "f"), doc("racine", "ana", null)],
    });
    expect(held).toEqual({
      names: [],
      projectIds: [],
      folderIds: [],
      detachedFolderIds: [],
      documentIds: [],
    });
  });

  it("retient un projet partagé, son arbre et ses pièces", () => {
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
        doc("piece", "ana", "sous"),
        doc("perso", "ana", "clients"),
      ],
    });
    expect(held.names).toEqual(["Dupont"]);
    expect(held.projectIds).toEqual(["p"]);
    expect(held.folderIds.sort()).toEqual(["f", "sous"]);
    // « clients » part avec le compte et emporterait le dossier du projet.
    expect(held.detachedFolderIds).toEqual(["f"]);
    expect(held.documentIds).toEqual(["piece"]);
  });

  it("retient les pièces rangées chez un autre, en nommant son projet", () => {
    const held = findSharedHoldings("ana", {
      projects: [{ id: "q", name: "Martin", userId: "bob", folderId: "racine" }],
      sharedProjectIds: ["q"],
      folders: [folder("racine", "bob"), folder("sous", "bob", "racine")],
      documents: [doc("piece", "ana", "sous")],
    });
    expect(held.names).toEqual(["Martin"]);
    expect(held.projectIds).toEqual([]);
    expect(held.documentIds).toEqual(["piece"]);
  });

  it("garde l'original quand une version partagée en dépend", () => {
    // La v2 est chez Bob, la v1 est restée chez Ana : supprimer la v1 efface la v2.
    const moved = findSharedHoldings("ana", {
      ...empty,
      folders: [folder("bob", "bob"), folder("ana", "ana")],
      documents: [doc("v1", "ana", "ana"), doc("v2", "ana", "bob", "v1")],
    });
    expect(moved.documentIds).toEqual(["v1", "v2"]);

    // Bob a versé une v2 sur un original d'Ana.
    const versioned = findSharedHoldings("ana", {
      ...empty,
      folders: [folder("ana", "ana")],
      documents: [doc("v1", "ana", "ana"), doc("v2", "bob", null, "v1")],
    });
    expect(versioned.documentIds).toEqual(["v1"]);
    expect(versioned.names).toEqual(["dossier ana"]);
  });
});
