import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Lance le vrai installeur avec un faux `docker` : seuls le téléchargement du
 * compose et /api/ready sont servis, par un serveur local.
 */
const INSTALLER = path.join(__dirname, "index.mjs");
const FAKE_DOCKER = `#!/bin/sh
echo "$*" >> "$FAKE/calls"
case "$*" in
  *"up -d"*) echo "$LOUIS_EMBEDDING_BASE_URL" > "$FAKE/env" ;;
  "image inspect"*revision*) echo abc123 ;;
  "image inspect"*version*) echo "$INSTALLED" ;;
  "pull "*) [ -z "$PULL_FAILS" ] ;;
  "volume inspect "*) [ -n "$VOLUME" ] ;;
  "ps -a"*) echo "$ORIGIN" ;;
  *"config --format json") cat >/dev/null; echo '{"name":"louis","volumes":{"louis-postgres":{"name":"louis_louis-postgres"}}}' ;;
esac
`;

let root: string;
let dir: string;
let server: Server;
let port: number;
let requested: string[];
let ready: boolean;

beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), "louis-installer-"));
  dir = path.join(root, "louis");
  mkdirSync(path.join(root, "bin"));
  writeFileSync(path.join(root, "bin/docker"), FAKE_DOCKER);
  chmodSync(path.join(root, "bin/docker"), 0o755);
  requested = [];
  ready = true;
  server = createServer((req, res) => {
    requested.push(req.url!);
    if (req.url === "/api/ready") {
      res.statusCode = ready ? 200 : 503;
      res.end(JSON.stringify({ checks: { db: { ok: ready }, redis: { ok: true } } }));
      ready = true;
    } else if (req.url === "/abc123/docker-compose.prod.yml") res.end("compose neuf\n");
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterEach(() => server.close());

function install(args: string[] = [], env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [INSTALLER, "--yes", "--dir", dir, "--port", String(port), "--repo-raw", `http://127.0.0.1:${port}/main`, ...args],
      // PATH réduit : ni vrai docker, ni ouverture du navigateur.
      { env: { NODE_ENV: "test", PATH: `${path.join(root, "bin")}:/bin`, FAKE: root, ...env } }
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => resolve({ code, output }));
  });
}
const read = (f: string) => readFileSync(path.join(dir, f), "utf8");
const calls = () => readFileSync(path.join(root, "calls"), "utf8");
const existing = (env: string) => {
  mkdirSync(dir);
  writeFileSync(path.join(dir, ".env"), env);
  writeFileSync(path.join(dir, "docker-compose.prod.yml"), "compose modifié\n");
};

describe("installeur", () => {
  it("installe la version demandée, avec le compose de son commit", async () => {
    ready = false; // la base met un peu de temps : l'installeur attend.
    const r = await install(["--tag", "v0.4.0"]);
    expect(r.output).toContain("Installation terminée");
    expect(r.code).toBe(0);
    expect(read(".env")).toContain("\nLOUIS_VERSION=0.4.0\n");
    expect(read("docker-compose.prod.yml")).toBe("compose neuf\n");
    expect(calls()).toContain("pull ghcr.io/association-dataring/louis:0.4.0");
    expect(requested.filter((u) => u === "/api/ready")).toHaveLength(2);
    for (const f of ["update.sh", "backup.sh", "restore.sh"])
      expect(statSync(path.join(dir, f)).mode & 0o111).toBeTruthy();
  });

  it("garde le registre demandé pour les mises à jour suivantes", async () => {
    const r = await install([], { LOUIS_IMAGE: "registre.cabinet.fr/louis" });
    expect(r.code).toBe(0);
    expect(read(".env")).toContain("\nLOUIS_IMAGE=registre.cabinet.fr/louis\n");
    expect((await install()).code).toBe(0);
    expect(calls().match(/^pull registre\.cabinet\.fr\/louis:latest$/gm)).toHaveLength(2);
  });

  it("refuse d'écraser une instance installée dans un autre dossier", async () => {
    const origin = path.join(root, "ailleurs");
    mkdirSync(origin);
    writeFileSync(path.join(origin, ".env"), "");
    const r = await install([], { VOLUME: "1", ORIGIN: origin });
    expect(r.code).toBe(1);
    expect(r.output).toContain(`--dir "${origin}"`);
    expect(existsSync(dir)).toBe(false);
    expect(calls()).not.toMatch(/pull|up -d/);
  });

  it("met à jour : compose remplacé et gardé, --tag appliqué, secrets intacts", async () => {
    existing(`ENCRYPTION_KEY=k$&=\r\nLOUIS_VERSION=v0.3.0\r\nLOUIS_PORT=${port}\r\n`);
    const r = await install(["--tag", "v0.4.0"], { INSTALLED: "0.3.0" });
    expect(r.code).toBe(0);
    expect(read(".env")).toBe(`ENCRYPTION_KEY=k$&=\r\nLOUIS_VERSION=0.4.0\r\nLOUIS_PORT=${port}\r\n`);
    expect(read("docker-compose.prod.yml")).toBe("compose neuf\n");
    const kept = readdirSync(dir).filter((f) => f.endsWith(".bak"));
    expect(kept.map(read)).toEqual(["compose modifié\n"]);
    // Le compose doit être en place avant le téléchargement des autres images.
    expect(calls().indexOf("pull ghcr.io")).toBeLessThan(calls().indexOf("prod.yml pull"));
  });

  it("met à jour sans --tag : un .env sans version reste inchangé", async () => {
    const env = `ENCRYPTION_KEY=k\nLOUIS_PORT=${port}`;
    existing(env);
    expect((await install()).code).toBe(0);
    expect(read(".env")).toBe(env);
    expect(calls()).toContain("louis:latest");
  });

  it("écrit une adresse d'embedding joignable et protège la clé", async () => {
    const r = await install([], {
      LOUIS_EMBEDDING_BASE_URL: "http://localhost:11434/v1",
      LOUIS_EMBEDDING_API_KEY: "ab$cd #1",
    });
    expect(r.code).toBe(0);
    expect(read(".env")).toContain(
      'LOUIS_EMBEDDING_BASE_URL=http://host.docker.internal:11434/v1\nLOUIS_EMBEDDING_MODEL=""\nLOUIS_EMBEDDING_API_KEY="ab\\$cd #1"\n'
    );
    // Compose préfère le terminal au .env : l'adresse brute ne doit pas y rester.
    expect(readFileSync(path.join(root, "env"), "utf8")).toBe("\n");
  });

  it("met à jour un .env commenté et corrige l'adresse d'embedding", async () => {
    existing(`LOUIS_VERSION="0.3.0" # figée\nLOUIS_EMBEDDING_BASE_URL=http://localhost:11434/v1\nLOUIS_PORT=${port}\n`);
    expect((await install()).code).toBe(0);
    expect(calls()).toContain("louis:0.3.0");
    expect(read(".env")).toBe(
      `LOUIS_VERSION="0.3.0" # figée\nLOUIS_EMBEDDING_BASE_URL=http://host.docker.internal:11434/v1\nLOUIS_PORT=${port}\n`
    );
  });

  it("refuse un retour à une version qui effacerait des données", async () => {
    existing(`LOUIS_PORT=${port}\n`);
    const r = await install(["--tag", "0.2.4"], { INSTALLED: "0.3.0", VOLUME: "1" });
    expect(r.code).toBe(1);
    expect(r.output).toContain("effacerait des données");
    expect(calls()).not.toMatch(/pull|up -d/);
  });

  it("reprend une installation ratée à cause du `v`, encore sans données", async () => {
    existing(`LOUIS_VERSION=v0.3.0\nLOUIS_PORT=${port}\n`);
    expect((await install(["--tag", "v0.3.0"])).code).toBe(0);
    expect(read(".env")).toBe(`LOUIS_VERSION=0.3.0\nLOUIS_PORT=${port}\n`);
  });

  it("s'arrête sans rien changer si l'image est introuvable", async () => {
    existing(`LOUIS_PORT=${port}\n`);
    const r = await install(["--tag", "9.9.9"], { INSTALLED: "0.3.0", PULL_FAILS: "1" });
    expect(r.code).toBe(1);
    expect(read(".env")).toBe(`LOUIS_PORT=${port}\n`);
    expect(read("docker-compose.prod.yml")).toBe("compose modifié\n");
    expect(calls()).not.toContain("up -d");
  });
});
