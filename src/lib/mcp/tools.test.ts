import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));

import { mcpToolName } from "./tools";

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
});
