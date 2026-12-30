import { inspect } from "node:util";
import { expect, it } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";
import "./query-error";

it("une erreur SQL affichée par Next.js ne montre pas les paramètres", () => {
  const err = new DrizzleQueryError(
    "insert into messages values ($1)",
    ["secret\n    at professionnel"],
    new Error("connexion perdue")
  );
  for (const shown of [inspect(err), inspect({ err }), inspect(new Error("x", { cause: err }))]) {
    expect(shown).toContain("insert into messages values ($1)");
    expect(shown).toContain("connexion perdue");
    expect(shown).not.toMatch(/secret|professionnel/);
  }
});

it("ni la ligne ou la valeur citée par Postgres", () => {
  const pg = (code: string, message: string) =>
    inspect(
      new DrizzleQueryError("insert", [], Object.assign(new Error(message), {
        code,
        detail: "Failing row contains (secret).",
        constraint_name: "messages_pk",
      }))
    );
  expect(pg("23502", "null value in column")).toMatch(/23502 null value in column messages_pk/);
  expect(pg("23502", "null value in column")).not.toContain("secret");
  expect(pg("22P02", 'invalid input syntax: "secret"')).not.toContain("secret");
});
