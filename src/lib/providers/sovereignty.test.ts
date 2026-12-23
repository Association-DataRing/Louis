import { describe, expect, it } from "vitest";
import { sovereigntyOf } from "./catalog";

describe("sovereigntyOf : endpoint OpenAI-compatible", () => {
  it.each([
    "http://localhost:11434/v1",
    "http://127.0.0.1:8080/v1",
    "http://192.168.1.20/v1",
    "http://172.20.0.3/v1",
    "http://[::1]:8000/v1",
    "http://ollama:11434/v1",
    "http://host.docker.internal:11434/v1",
    "https://ia.cabinet.lan/v1",
  ])("%s est local", (url) => {
    expect(sovereigntyOf("openai_compatible", url)).toBe("local");
  });

  it.each([
    "https://api.deepseek.com/v1",
    "http://8.8.8.8/v1",
    "http://172.32.0.1/v1",
    "https://10.exemple.com/v1",
    "https://localhost.exemple.com/v1",
    "pas une url",
    null,
  ])("%s reste à vérifier", (url) => {
    expect(sovereigntyOf("openai_compatible", url)).toBe("unknown");
  });

  it("ne change rien pour les autres providers", () => {
    expect(sovereigntyOf("mistral", "http://localhost/v1")).toBe("fr");
    expect(sovereigntyOf("openai")).toBe("us");
  });
});
