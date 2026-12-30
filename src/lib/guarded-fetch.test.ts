import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { guardedFetch } from "./guarded-fetch";

const dns = vi.hoisted(() => ({ address: "127.0.0.1" }));
vi.mock("node:dns", () => ({
  lookup: (_h: string, _o: object, cb: (e: null, a: object[]) => void) =>
    cb(null, [{ address: dns.address, family: dns.address.includes(":") ? 6 : 4 }]),
}));

let server: Server;
let port: number;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/" });
    }
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());
afterEach(() => vi.unstubAllEnvs());

const cause = (url: string) =>
  guardedFetch(url, { signal: AbortSignal.timeout(2000) }).then(
    () => "joint",
    (e: Error) => (e.cause as Error)?.name ?? e.name
  );

it("joint un service local, cas d'usage normal d'une instance auto-hébergée", async () => {
  dns.address = "127.0.0.1";
  const res = await guardedFetch(`http://ollama.exemple.fr:${port}/`);
  expect(await res.text()).toBe("ok");
});

it("refuse un domaine qui résout vers une adresse interdite", async () => {
  for (const address of ["169.254.169.254", "fe80::1", "::ffff:169.254.169.254"]) {
    dns.address = address;
    expect(await cause(`http://public-${address.length}.exemple.fr/`)).toBe("SsrfError");
  }
});

it("refuse une redirection vers l'adresse de métadonnées", async () => {
  dns.address = "127.0.0.1";
  expect(await cause(`http://ollama.exemple.fr:${port}/redirect`)).toBe("SsrfError");
});

it("mode strict : refuse un domaine public qui mène au réseau local", async () => {
  vi.stubEnv("LOUIS_SSRF_STRICT", "1");
  dns.address = "10.0.0.8";
  expect(await cause("http://autre.exemple.fr/")).toBe("SsrfError");
});
