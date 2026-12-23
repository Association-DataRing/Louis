import { tool } from "ai";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { cabinetSettings, documents } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { storeBuffer } from "@/lib/docgen";
import { fetchDocumentBytes } from "@/lib/document-crypto";
import { runTool, toolError, toolOk } from "@/lib/tools/result";
import {
  MAX_INPUT_BYTES,
  MAX_INPUT_FILES,
  runInSandbox,
  sandboxUrl,
  SandboxUnavailableError,
  uniqueNames,
  type SandboxFile,
  type SandboxResult,
} from "./client";

/** Service installé ET non désactivé par l'admin (/admin/cabinet). */
export async function codeExecutionEnabled(): Promise<boolean> {
  if (!sandboxUrl()) return false;
  const [settings] = await db
    .select({ enabled: cabinetSettings.codeExecutionEnabled })
    .from(cabinetSettings)
    .where(eq(cabinetSettings.id, 1))
    .limit(1);
  return settings?.enabled ?? true;
}

const DESCRIPTION = `Exécute du Python dans un bac à sable isolé pour CRÉER ou TRANSFORMER des fichiers, ou faire un calcul fiable. Utilisez-le pour : classeur Excel (formules, mise en forme, graphiques), présentation PowerPoint, graphique, document Word ou PDF dont la mise en page dépasse generate_document, remplissage d'un modèle Word existant, fusion ou découpage de PDF, calculs (intérêts, échéanciers, indemnités, délais), analyse de tableaux. Pour un courrier, une note ou un acte simple, préférez generate_document. Pour réviser un .docx avec marques de révision, utilisez edit_document.

Règles :
- Fichiers fournis via document_ids : lisibles dans input/ sous leur nom (faites os.listdir("input") en cas de doute). Rien d'autre n'est accessible.
- Écrivez les livrables dans output/, avec un nom de fichier clair en français. Formats acceptés : docx, xlsx, pptx, pdf, png, jpg, csv, txt, md, json. Pas de macros ni de contenu lié à une adresse distante. Chaque fichier devient un document de l'utilisateur et s'affiche en carte dans le chat : n'écrivez pas de lien.
- Bibliothèques : python-docx, openpyxl, pandas, python-pptx, reportlab, pypdf, pdfplumber, matplotlib, Pillow, numpy. Aucun accès à Internet, aucune installation possible, 60 secondes au plus.
- Dans Excel, écrivez de vraies formules plutôt que des résultats calculés, pour que l'utilisateur puisse les vérifier. Noms de fonctions en anglais (SUM, IF), Excel les traduit à l'ouverture. INDIRECT, LAMBDA et les fonctions qui lisent une adresse web sont refusées.
- Rien n'est conservé d'un appel à l'autre : redonnez le script complet. S'il échoue, corrigez-le d'après l'erreur et relancez.
- print() vous renvoie du texte (20 000 caractères au plus).`;

const FAILURES: Record<Exclude<SandboxResult["outcome"], "ok">, string> = {
  error: "Le script a échoué.",
  killed: "Le script a été arrêté (mémoire ou ressources dépassées).",
  timeout: "Le script a dépassé 60 secondes.",
};

export function buildRunCodeTool({
  userId,
  scopedDocIds,
  folderId,
}: {
  userId: string;
  /** Documents du projet courant. `null` hors projet : ceux de l'utilisateur. */
  scopedDocIds: Set<string> | null;
  folderId: string | null;
}) {
  return tool({
    description: DESCRIPTION,
    inputSchema: z.object({
      title: z
        .string()
        .min(1)
        .max(120)
        .describe("Ce que fait le script, en quelques mots, pour l'utilisateur."),
      code: z.string().min(1).max(100_000).describe("Script Python complet."),
      document_ids: z
        .array(z.uuid())
        .max(MAX_INPUT_FILES)
        .optional()
        .describe(
          "UUID des documents à fournir au script (via list_documents). Uniquement ceux dont il a besoin."
        ),
    }),
    execute: async ({ title, code, document_ids }, { abortSignal }) =>
      runTool(async () => {
        const ids = [...new Set(document_ids ?? [])];
        if (scopedDocIds && ids.some((id) => !scopedDocIds.has(id))) {
          return toolError(
            "validation",
            "Un des documents n'appartient pas au projet courant."
          );
        }
        // Même règle d'accès que read_document : le périmètre du projet fait
        // foi quand il existe, sinon seuls les documents de l'utilisateur.
        const docs =
          ids.length === 0
            ? []
            : await db
                .select({
                  id: documents.id,
                  filename: documents.filename,
                  sizeBytes: documents.sizeBytes,
                  storageKey: documents.storageKey,
                  encDek: documents.encDek,
                  dekNonce: documents.dekNonce,
                })
                .from(documents)
                .where(
                  scopedDocIds
                    ? inArray(documents.id, ids)
                    : and(inArray(documents.id, ids), eq(documents.userId, userId))
                );
        if (docs.length !== ids.length) {
          return toolError("validation", "Document introuvable.");
        }
        if (docs.reduce((sum, d) => sum + d.sizeBytes, 0) > MAX_INPUT_BYTES) {
          return toolError("validation", "Les documents fournis dépassent 40 Mo.");
        }

        const names = uniqueNames(docs.map((d) => d.filename));
        const files: SandboxFile[] = [];
        for (const [i, doc] of docs.entries()) {
          files.push({ name: names[i], data: await fetchDocumentBytes(doc) });
        }

        let result: SandboxResult;
        try {
          result = await runInSandbox({ code, files }, abortSignal);
        } catch (err) {
          if (err instanceof SandboxUnavailableError) {
            return toolError(
              "network",
              `${err.message} Pour un document Word ou PDF simple, utilisez generate_document.`
            );
          }
          throw err;
        }

        await recordAudit({
          userId,
          action: "code.run",
          meta: {
            title,
            outcome: result.outcome,
            documentIds: ids,
            files: result.files.map((f) => f.name),
            refused: result.refused.length,
          },
        });

        // Un script interrompu peut laisser un fichier à moitié écrit : on ne
        // garde rien, le modèle corrige et relance.
        if (result.outcome !== "ok") {
          return toolError(
            result.outcome === "timeout" ? "timeout" : "validation",
            [FAILURES[result.outcome], result.stderr.slice(-6000), result.stdout.slice(-2000)]
              .filter(Boolean)
              .join("\n\n")
          );
        }

        const stored = [];
        for (const file of result.files) {
          const doc = await storeBuffer({
            buffer: file.data,
            contentType: file.contentType,
            filename: file.name,
            userId,
            folderId,
          });
          stored.push({
            document_id: doc.documentId,
            filename: doc.filename,
            format: file.ext,
          });
        }
        if (stored.length === 0 && result.refused.length > 0) {
          return toolError(
            "validation",
            `Aucun fichier accepté :\n${result.refused
              .map((r) => `${r.name} : ${r.reason}`)
              .join("\n")}`
          );
        }
        return toolOk({
          files: stored,
          refused: result.refused,
          stdout: result.stdout,
          ...(stored.length === 0 && {
            note: "Aucun fichier reçu : seuls ceux écrits dans output/ sont conservés.",
          }),
        });
      }),
  });
}
