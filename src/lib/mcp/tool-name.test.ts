import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolSet } from "ai";
import { isApprovalGated } from "@/lib/ai/approval";
import { filterTools } from "@/lib/orchestrator/agents/default";
import { mcpToolName } from "./tool-name";

vi.mock("@/db", () => ({ db: {} }));

afterEach(() => vi.unstubAllEnvs());

describe("mcpToolName", () => {
  it("garde les noms courts tels quels", () => {
    expect(mcpToolName("Jira", "Create.Issue", {})).toBe(
      "mcp__jira__create_issue"
    );
  });

  it("reste unique et sous 64 caractères, même avec des libellés longs", () => {
    const taken: Record<string, true> = {};
    for (let i = 0; i < 12; i++) {
      const name = mcpToolName("Serveur ".repeat(20), "outil ".repeat(20), taken);
      expect(name.length).toBeLessThanOrEqual(64);
      expect(name in taken).toBe(false);
      taken[name] = true;
    }
  });

  it("un nom complet enregistré vaut toujours pour l'approbation et l'agent", () => {
    const server = "gestion_documentaire_du_cabinet_principal";
    const full = `mcp__${server}__supprimer_definitivement_un_dossier`;
    const name = mcpToolName(server, "supprimer_definitivement_un_dossier", {});
    expect(full.length).toBeGreaterThan(64);
    expect(name).not.toBe(full);

    vi.stubEnv("LOUIS_APPROVAL_TOOLS", full);
    expect(isApprovalGated(name)).toBe(true);
    expect(isApprovalGated(mcpToolName(server, "lire", {}))).toBe(false);

    const tools = { [name]: {}, autre: {} } as unknown as ToolSet;
    expect(Object.keys(filterTools(tools, [full]))).toEqual([name]);
  });
});
