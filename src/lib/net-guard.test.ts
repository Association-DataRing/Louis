import { describe, it, expect, afterEach } from "vitest";
import { assertSafeUrl, SsrfError } from "./net-guard";

afterEach(() => {
  delete process.env.LOUIS_SSRF_STRICT;
});

describe("assertSafeUrl: cibles toujours bloquées", () => {
  it("bloque l'endpoint de métadonnées cloud 169.254.169.254", () => {
    expect(() => assertSafeUrl("http://169.254.169.254/latest/meta-data/")).toThrow(
      SsrfError
    );
  });

  it("bloque tout le link-local 169.254.0.0/16", () => {
    expect(() => assertSafeUrl("http://169.254.1.2:8080/")).toThrow(SsrfError);
  });

  it("bloque le link-local IPv6 fe80::", () => {
    expect(() => assertSafeUrl("http://[fe80::1]/")).toThrow(SsrfError);
  });

  it("bloque metadata.google.internal", () => {
    expect(() => assertSafeUrl("http://metadata.google.internal/")).toThrow(
      SsrfError
    );
  });

  it("bloque les protocoles non http(s)", () => {
    expect(() => assertSafeUrl("file:///etc/passwd")).toThrow(SsrfError);
    expect(() => assertSafeUrl("gopher://x/")).toThrow(SsrfError);
  });

  it("lève sur une URL invalide", () => {
    expect(() => assertSafeUrl("pas une url")).toThrow(SsrfError);
  });
});

describe("assertSafeUrl: auto-hébergement autorisé par défaut", () => {
  it("autorise localhost (Ollama)", () => {
    expect(assertSafeUrl("http://localhost:11434/v1").hostname).toBe("localhost");
  });

  it("autorise une IP LAN RFC1918 (vLLM sur le réseau du cabinet)", () => {
    expect(assertSafeUrl("http://192.168.1.50:8000/v1").hostname).toBe(
      "192.168.1.50"
    );
  });

  it("autorise un endpoint public https", () => {
    expect(assertSafeUrl("https://api.mistral.ai/v1").protocol).toBe("https:");
  });
});

describe("assertSafeUrl: mode strict (multi-tenant)", () => {
  it("bloque localhost et le LAN quand LOUIS_SSRF_STRICT=1", () => {
    process.env.LOUIS_SSRF_STRICT = "1";
    expect(() => assertSafeUrl("http://localhost:11434/")).toThrow(SsrfError);
    expect(() => assertSafeUrl("http://10.0.0.5/")).toThrow(SsrfError);
    expect(() => assertSafeUrl("http://192.168.0.1/")).toThrow(SsrfError);
    // Noms qui résolvent vers l'hôte ou un service Docker voisin.
    for (const host of [
      "host.docker.internal:11434",
      "gateway.docker.internal",
      "HOST.docker.internal.",
      "minio:9000",
      "redis:6379",
      "minio.louis_default:9000",
      "nas.home.arpa",
      "srv.corp",
      "100.64.0.1",
      "ollama.lan",
      "nas.local",
      "[::1]",
      "[fd00::1]",
      "app.localhost",
    ]) {
      expect(() => assertSafeUrl(`http://${host}/`), host).toThrow(SsrfError);
    }
    // Un endpoint public reste autorisé.
    expect(assertSafeUrl("https://api.openai.com/v1").protocol).toBe("https:");
    expect(assertSafeUrl("https://mon_api.exemple.fr/").protocol).toBe("https:");
    expect(assertSafeUrl("http://100.128.0.1/").protocol).toBe("http:");
  });
});
