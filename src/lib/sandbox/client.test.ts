import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInSandbox, SandboxUnavailableError, uniqueNames } from "./client";

const b64 = (s: string | number[]) =>
  Buffer.from(s as string).toString("base64");

describe("client du bac à sable", () => {
  let dir: string;
  let server: http.Server;
  let respond: (body: string) => { status?: number; body: unknown };

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "sbx-"));
    const socket = path.join(dir, "s.sock");
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const r = respond(body);
        res.writeHead(r.status ?? 200).end(JSON.stringify(r.body));
      });
    });
    await new Promise<void>((ok) => server.listen(socket, ok));
    vi.stubEnv("LOUIS_SANDBOX_URL", `unix:${socket}`);
  });

  afterEach(() => {
    server.close();
    rmSync(dir, { recursive: true });
    vi.unstubAllEnvs();
  });

  const base = { outcome: "ok", stdout: "", stderr: "", files: [], refused: [] };

  it("transmet le code et les fichiers, rend les fichiers produits", async () => {
    respond = (body) => {
      const sent = JSON.parse(body);
      expect(Buffer.from(sent.files[0].data, "base64").toString()).toBe("salut");
      return { body: { ...base, stdout: sent.code, files: [{ name: "a.csv", data: b64("x,y") }] } };
    };
    const r = await runInSandbox({
      code: "print(1)",
      files: [{ name: "in.txt", data: Buffer.from("salut") }],
    });
    expect(r.stdout).toBe("print(1)");
    expect(r.files).toMatchObject([{ name: "a.csv", contentType: "text/csv" }]);
  });

  it("revérifie noms et contenus : un bac à sable compromis ne choisit pas", async () => {
    respond = () => ({
      body: {
        ...base,
        files: [
          { name: "../../etc/x.html", data: b64("<script>") },
          { name: "x.svg", data: b64("<svg/>") },
          { name: "faux.pdf", data: b64("<html>") },
          { name: "constructor", data: b64("x") },
          { name: "../../ok.png", data: b64([0x89, 0x50, 0x4e, 0x47, 1]) },
        ],
      },
    });
    const r = await runInSandbox({ code: "", files: [] });
    expect(r.files.map((f) => f.name)).toEqual(["_/../ok.png".replaceAll("/", "_")]);
    expect(r.refused).toHaveLength(4);
  });

  it("signale un service occupé ou absent", async () => {
    respond = () => ({ status: 503, body: {} });
    await expect(runInSandbox({ code: "", files: [] })).rejects.toThrow(/occupé/);
    vi.stubEnv("LOUIS_SANDBOX_URL", "unix:/nulle/part.sock");
    await expect(runInSandbox({ code: "", files: [] })).rejects.toBeInstanceOf(
      SandboxUnavailableError
    );
  });

  it("rend les noms distincts et sans chemin", () => {
    expect(uniqueNames(["a/b.docx", "a_b.docx", "A_B.docx", "..", ""])).toEqual([
      "a_b.docx",
      "a_b (2).docx",
      "A_B (3).docx",
      "_",
      "fichier",
    ]);
  });
});
