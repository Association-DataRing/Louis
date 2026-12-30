import { describe, expect, it } from "vitest";
import {
  parseError,
  SESSION_EXPIRED,
  TOO_MANY_MESSAGES,
} from "./parse-chat-error";

const key = (msg: string) => parseError(new Error(msg)).key;

describe("parseError", () => {
  it("n'accuse pas le fournisseur des refus de Louis", () => {
    expect(
      key(JSON.stringify({ error: "quota_exceeded", message: "Quota mensuel" }))
    ).toBe("quotaExceeded");
    expect(key(SESSION_EXPIRED)).toBe("sessionExpired");
    expect(key(TOO_MANY_MESSAGES)).toBe("tooManyMessages");
  });

  it("reconnaît toujours les erreurs du fournisseur", () => {
    expect(key("Incorrect API key provided")).toBe("invalidKey");
    expect(key("You exceeded your current quota")).toBe("rateLimit");
    expect(key("HTTP 401")).toBe("invalidKey");
  });

  it("ne prend pas un nombre de tokens pour un code HTTP", () => {
    const msg = "maximum context length is 14290 tokens, you sent 14012";
    expect(parseError(new Error(msg))).toEqual({
      key: "generic",
      rawMessage: msg,
    });
  });
});
