import { afterEach, describe, expect, it } from "vitest";
import { assertSafeUrl } from "./net-guard";

afterEach(() => {
  delete process.env.LOUIS_SSRF_STRICT;
});

describe("assertSafeUrl : autres écritures d'une adresse interdite", () => {
  it.each([
    "http://[::ffff:169.254.169.254]/",
    "http://[::ffff:a9fe:a9fe]/",
    "http://[::169.254.169.254]/",
    "http://[64:ff9b::169.254.169.254]/",
    "http://169.254.169.254./",
    "http://2852039166/",
    "http://0xa9.0xfe.0xa9.0xfe/",
    "http://metadata.google.internal./",
    "http://[::ffff:0.0.0.0]/",
  ])("bloque %s", (url) => {
    expect(() => assertSafeUrl(url)).toThrow(/interdit/);
  });

  it.each([
    "http://[::1]:11434/v1",
    "http://[::ffff:127.0.0.1]/v1",
    "http://[::ffff:10.0.0.5]/v1",
    "http://localhost./v1",
    "http://api.localhost/v1",
  ])("%s : permis par défaut, bloqué en mode strict", (url) => {
    expect(() => assertSafeUrl(url)).not.toThrow();
    process.env.LOUIS_SSRF_STRICT = "1";
    expect(() => assertSafeUrl(url)).toThrow(/privé/);
  });

  it("laisse passer les adresses publiques", () => {
    process.env.LOUIS_SSRF_STRICT = "1";
    for (const u of ["https://api.mistral.ai/v1", "http://[2606:4700::1111]/", "http://[::ffff:8.8.8.8]/"])
      expect(() => assertSafeUrl(u)).not.toThrow();
  });
});
