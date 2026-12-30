import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

describe("bodacc", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("bodaccSearch", () => {
    it("interroge l'API OpenDataSoft BODACC et normalise les résultats", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          total_count: 3,
          results: [
            {
              numeroannonce: "A-2024-001",
              familleavis_lib: "Procédure collective",
              typeavis_lib: "Jugement",
              commercant: "SAS EXAMPLE",
              dateparution: "2024-06-01",
              tribunal: "TC Paris",
              registre: ["123 456 789", "123456789"],
              cp: "75001",
              ville: "Paris",
              url_complete: "https://www.bodacc.fr/annonce/A-2024-001",
            },
          ],
        }),
      });

      const { bodaccSearch } = await import("./bodacc");
      const result = await bodaccSearch("EXAMPLE", { departement: "75" });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.data.hits).toHaveLength(1);
      expect(result.data.hits[0].id).toBe("BODACC-A-2024-001");
      expect(result.data.hits[0].type).toBe("Procédure collective");
      expect(result.data.hits[0].commercant).toBe("SAS EXAMPLE");
      expect(result.data.total).toBe(3);

      const url = mockFetch.mock.calls[0][0] as string;
      expect(url).toContain("bodacc-datadila.opendatasoft.com");
      expect(url).toContain("annonces-commerciales");
      // L'API ignore `q` sans le dire : elle rendait alors les 5 dernières
      // annonces de France, quelle que soit l'entreprise demandée.
      const params = new URL(url).searchParams;
      expect(params.get("q")).toBeNull();
      expect(params.get("where")).toBe(
        'search(commercant, "EXAMPLE") AND numerodepartement = "75"'
      );
    });

    it("cherche un SIREN dans le registre, et neutralise les guillemets", async () => {
      const empty = { ok: true, json: async () => ({ total_count: 0, results: [] }) };
      mockFetch.mockResolvedValue(empty);
      const { bodaccSearch } = await import("./bodacc");
      const where = (n: number) =>
        new URL(mockFetch.mock.calls[n][0] as string).searchParams.get("where");

      await bodaccSearch("451 321 335", { famille: "collective" });
      expect(where(0)).toBe(
        'search(registre, "451321335") AND familleavis = "collective"'
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);

      await bodaccSearch('x") OR search("y');
      expect(where(1)).toBe('search(commercant, "x ) OR search( y")');
      expect(where(2)).toBe('search("x ) OR search( y")');
    });

    it("gère une erreur serveur gracieusement", async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 503 });

      const { bodaccSearch } = await import("./bodacc");
      const result = await bodaccSearch("test");

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe("server");
    });
  });
});
