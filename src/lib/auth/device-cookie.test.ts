import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceCookie, readDeviceCookie } from "./device-cookie";

beforeEach(() => vi.stubEnv("AUTH_SECRET", "secret-de-test"));
afterEach(() => vi.unstubAllEnvs());

describe("device cookie", () => {
  it("reconnaît l'appareil pour son email, sans tenir compte de la casse", () => {
    const cookie = createDeviceCookie("Avocat@cabinet.fr", 3);
    expect(readDeviceCookie(cookie, "avocat@cabinet.fr")).toEqual({
      id: cookie.split(".")[0],
      tokenVersion: 3,
    });
  });

  it("refuse un autre email, une valeur modifiée ou absente", () => {
    const cookie = createDeviceCookie("a@cabinet.fr", 3);
    const [id, version, signature] = cookie.split(".");
    expect(readDeviceCookie(cookie, "b@cabinet.fr")).toBeNull();
    expect(readDeviceCookie(`autre.${version}.${signature}`, "a@cabinet.fr")).toBeNull();
    expect(readDeviceCookie(`${id}.${version}.${"x".repeat(43)}`, "a@cabinet.fr")).toBeNull();
    expect(readDeviceCookie(`${id}.4.${signature}`, "a@cabinet.fr")).toBeNull();
    expect(readDeviceCookie(id, "a@cabinet.fr")).toBeNull();
    expect(readDeviceCookie(undefined, "a@cabinet.fr")).toBeNull();
  });

  it("refuse un cookie signé avec un autre secret", () => {
    const cookie = createDeviceCookie("a@cabinet.fr", 3);
    vi.stubEnv("AUTH_SECRET", "nouveau-secret");
    expect(readDeviceCookie(cookie, "a@cabinet.fr")).toBeNull();
  });
});
