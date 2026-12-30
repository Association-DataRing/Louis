import { afterEach, expect, it, vi } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("ne journalise pas les paramètres d'une requête SQL en échec", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const { log } = await import("./log");
  const err = new DrizzleQueryError(
    "insert into messages values ($1)",
    ["secret\nprofessionnel"],
    new Error("connexion perdue")
  );

  log.error("chat-persist", "échec", { error: err.message });

  const line = String(write.mock.calls[0][0]);
  expect(line).toContain("insert into messages values ($1)");
  expect(line).not.toContain("secret");
  expect(line).not.toContain("professionnel");
});
