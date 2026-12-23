import http from "node:http";
import { z } from "zod";

/**
 * Client du bac à sable (conteneur `sandbox`, cf. sandbox/sandbox.py). Le
 * conteneur exécute du code non fiable : sa réponse est traitée comme telle
 * (taille bornée, structure validée, noms et contenus revérifiés ici).
 */

const MB = 1024 * 1024;
const MAX_RESPONSE_BYTES = 50 * MB;
/** File d'attente (60 s) + exécution (120 s au plus) + contrôle des fichiers. */
const TIMEOUT_MS = 240_000;

export const MAX_INPUT_BYTES = 40 * MB;
export const MAX_INPUT_FILES = 10;
const MAX_OUTPUT_FILES = 10;

/**
 * Formats qu'une exécution peut produire. Ni HTML ni SVG : servis depuis
 * l'origine de Louis, ils pourraient y exécuter du script. Ni format à macros.
 */
const OUTPUT_TYPES: Record<string, { contentType: string; magic?: number[] }> = {
  docx: {
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    magic: [0x50, 0x4b, 3, 4],
  },
  xlsx: {
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    magic: [0x50, 0x4b, 3, 4],
  },
  pptx: {
    contentType:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    magic: [0x50, 0x4b, 3, 4],
  },
  pdf: { contentType: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46] },
  png: { contentType: "image/png", magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { contentType: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  csv: { contentType: "text/csv" },
  txt: { contentType: "text/plain" },
  md: { contentType: "text/markdown" },
  json: { contentType: "text/plain" },
};

const responseSchema = z.object({
  outcome: z.enum(["ok", "error", "killed", "timeout"]),
  stdout: z.string().max(100_000),
  stderr: z.string().max(100_000),
  files: z.array(z.object({ name: z.string(), data: z.string() })).max(MAX_OUTPUT_FILES),
  refused: z.array(z.object({ name: z.string(), reason: z.string() })).max(100),
});

export type SandboxFile = { name: string; data: Buffer };
export type SandboxOutput = SandboxFile & { ext: string; contentType: string };
export type SandboxResult = {
  outcome: "ok" | "error" | "killed" | "timeout";
  stdout: string;
  stderr: string;
  files: SandboxOutput[];
  refused: { name: string; reason: string }[];
};

export class SandboxUnavailableError extends Error {}

/** `unix:/chemin.sock` en production, `http://127.0.0.1:port` en développement. */
export function sandboxUrl(): string | null {
  return process.env.LOUIS_SANDBOX_URL?.trim() || null;
}

/** Nom de fichier sans chemin ni caractère de contrôle, borné. */
export function safeName(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "_")
    .replace(/^\.+/, "_")
    .trim();
  const ext = /\.[A-Za-z0-9]{1,5}$/.exec(cleaned)?.[0] ?? "";
  return cleaned.slice(0, cleaned.length - ext.length).slice(0, 90) + ext || "fichier";
}

/** Noms distincts : deux documents peuvent s'appeler « contrat.docx ». */
export function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((raw) => {
    const name = safeName(raw);
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let candidate = name;
    for (let i = 2; seen.has(candidate.toLowerCase()); i++) {
      candidate = `${stem} (${i})${ext}`;
    }
    seen.add(candidate.toLowerCase());
    return candidate;
  });
}

function post(url: string, body: string, signal?: AbortSignal): Promise<Buffer> {
  const target = url.startsWith("unix:")
    ? { socketPath: url.slice("unix:".length), path: "/run" }
    : { hostname: new URL(url).hostname, port: new URL(url).port, path: "/run" };
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        ...target,
        method: "POST",
        agent: false,
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          "X-Louis-Sandbox": "1",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(new Error("Réponse du bac à sable trop volumineuse."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () =>
          res.statusCode === 200
            ? resolve(Buffer.concat(chunks))
            : reject(
                new SandboxUnavailableError(
                  res.statusCode === 503
                    ? "Le bac à sable est occupé. Réessayez dans un instant."
                    : `Le bac à sable a refusé la demande (${res.statusCode}).`
                )
              )
        );
      }
    );
    req.on("error", (err: NodeJS.ErrnoException) =>
      reject(
        err.code && ["ENOENT", "ECONNREFUSED", "ECONNRESET", "EACCES"].includes(err.code)
          ? new SandboxUnavailableError("Le bac à sable ne répond pas.")
          : err
      )
    );
    req.end(body);
  });
}

export async function runInSandbox(
  { code, files }: { code: string; files: SandboxFile[] },
  signal?: AbortSignal
): Promise<SandboxResult> {
  const url = sandboxUrl();
  if (!url) throw new SandboxUnavailableError("Le bac à sable n'est pas configuré.");

  const raw = await post(
    url,
    JSON.stringify({
      code,
      files: files.map((f) => ({ name: f.name, data: f.data.toString("base64") })),
    }),
    signal
  );
  const result = responseSchema.parse(JSON.parse(raw.toString("utf8")));

  const outputs: SandboxOutput[] = [];
  const refused = [...result.refused];
  const names = uniqueNames(result.files.map((f) => f.name));
  result.files.forEach((file, i) => {
    const name = names[i];
    const ext = name.split(".").pop()!.toLowerCase().replace("jpeg", "jpg");
    const type = Object.hasOwn(OUTPUT_TYPES, ext) ? OUTPUT_TYPES[ext] : null;
    const data = Buffer.from(file.data, "base64");
    if (!type || type.magic?.some((byte, j) => data[j] !== byte)) {
      refused.push({ name, reason: "format non autorisé" });
      return;
    }
    outputs.push({ name, data, ext, contentType: type.contentType });
  });
  return { ...result, files: outputs, refused };
}
