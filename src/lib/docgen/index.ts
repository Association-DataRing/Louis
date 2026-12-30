import { nanoid } from "nanoid";
import { generateDocx } from "./docx";
import { generatePdf } from "./pdf";
import { docxToPdf } from "./libreoffice";
import { db } from "@/db";
import { documents } from "@/db/schema";
import { uploadObject } from "@/lib/storage";
import { extractText, isSupportedContentType } from "@/lib/extract";
import {
  generateDek,
  encryptWithDek,
  wrapDek,
} from "@/lib/crypto-envelope";
import { log } from "@/lib/log";
import type { DocumentSpec } from "./types";

export type DocFormat = "docx" | "pdf";

const CONTENT_TYPES: Record<DocFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

/** Formats Office dont LibreOffice produit l'aperçu PDF. */
const PREVIEWABLE: Record<string, string> = {
  [CONTENT_TYPES.docx]: "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
};

/**
 * Génère un document à partir d'un DocumentSpec, le stocke dans S3 comme
 * tous les autres fichiers de l'utilisateur, crée une row dans `documents`
 * avec extracted_text calculé. Le document devient un citoyen de plein
 * droit (visible dans /documents, attachable au chat, indexable RAG…).
 *
 * Approche unifiée : pas de "fichiers éphémères" séparés, tout passe
 * par la même table — un avocat retrouvera la mise en demeure d'hier
 * dans son dossier client.
 */
export async function generateAndStore({
  format,
  spec,
  userId,
  projectId,
  folderId,
}: {
  format: DocFormat;
  spec: DocumentSpec;
  userId: string;
  projectId?: string | null;
  folderId?: string | null;
}): Promise<{ documentId: string; filename: string; format: DocFormat }> {
  const buffer =
    format === "docx" ? await generateDocx(spec) : await generatePdf(spec);
  const contentType = CONTENT_TYPES[format];

  const safe = spec.title
    .replace(/[^a-zA-Z0-9_\- ]+/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 60)
    .trim();
  const filename = `${safe || "document"}.${format}`;

  return storeBuffer({
    buffer,
    contentType,
    filename,
    userId,
    projectId,
    folderId,
  });
}

/**
 * Persiste un Buffer dans S3 + row dans documents. Utilisé par
 * generate_document (sortie de generateDocx/Pdf), edit_document (sortie de
 * applyTrackedEdits) et run_code (fichiers produits dans le bac à sable).
 *
 * `parentDocumentId` + `version` permettent d'enregistrer une révision
 * (édition WYSIWYG du DocPanel) rattachée à la famille du document d'origine.
 */
export async function storeBuffer({
  buffer,
  contentType,
  filename,
  userId,
  projectId,
  folderId,
  parentDocumentId,
  version,
}: {
  buffer: Buffer;
  contentType: string;
  filename: string;
  userId: string;
  projectId?: string | null;
  folderId?: string | null;
  parentDocumentId?: string | null;
  version?: number;
}): Promise<{ documentId: string; filename: string; format: DocFormat }> {
  const baseKey = `${userId}/louis-generated/${nanoid()}-${filename}`;

  // Extraction texte best-effort sur le buffer en clair
  let plainExtractedText: string | null = null;
  let textFormat: "text" | "markdown" = "text";
  let extractionStatus = "ok";
  let extractionError: string | null = null;
  try {
    const result = await extractText(buffer, contentType);
    plainExtractedText = result.text;
    textFormat = result.format;
    if (result.truncated) extractionStatus = "truncated";
  } catch (err) {
    // Image, tableur… : pas de texte à extraire, ce n'est pas un échec.
    if (isSupportedContentType(contentType)) {
      extractionStatus = "failed";
      extractionError = err instanceof Error ? err.message : "Extraction failed";
    } else {
      extractionStatus = "unsupported";
    }
  }

  // Chiffrement à enveloppe (ADR 0005 Phase 1)
  const dek = await generateDek();
  let encryptedBuffer: Buffer;
  let dekNonce: string;
  let encExtractedText: string | null = null;
  let extractedTextNonce: string | null = null;
  let encDek: string;
  let previewStorageKey: string | null = null;
  let previewNonce: string | null = null;
  try {
    const encBlob = await encryptWithDek(buffer, dek);
    encryptedBuffer = encBlob.ciphertext;
    dekNonce = encBlob.nonce;
    if (plainExtractedText) {
      const encText = await encryptWithDek(
        Buffer.from(plainExtractedText, "utf8"),
        dek
      );
      encExtractedText = encText.ciphertext.toString("base64");
      extractedTextNonce = encText.nonce;
    }
    encDek = wrapDek(dek);

    await uploadObject(baseKey, encryptedBuffer, contentType);

    // Pour les fichiers Office, on tente une conversion LibreOffice → PDF pour avoir
    // un preview visuellement identique à ce que l'utilisateur verra dans
    // Word. Échec silencieux : on retombe sur la preview HTML mammoth.
    const pdfBuffer = PREVIEWABLE[contentType]
      ? await docxToPdf(buffer, PREVIEWABLE[contentType])
      : null;
    if (pdfBuffer) {
      try {
        const encPreview = await encryptWithDek(pdfBuffer, dek);
        const key = `${baseKey}.preview.pdf`;
        await uploadObject(key, encPreview.ciphertext, CONTENT_TYPES.pdf);
        previewStorageKey = key;
        previewNonce = encPreview.nonce;
      } catch (err) {
        log.warn("docgen", "preview PDF upload failed", {
          error: err instanceof Error ? err.message : err,
        });
      }
    }
  } finally {
    dek.fill(0);
  }

  const [row] = await db
    .insert(documents)
    .values({
      userId,
      projectId: projectId ?? null,
      folderId: folderId ?? null,
      parentDocumentId: parentDocumentId ?? null,
      version: version ?? 1,
      filename,
      contentType,
      sizeBytes: buffer.length,
      storageKey: baseKey,
      previewStorageKey,
      previewNonce,
      encDek,
      dekNonce,
      encExtractedText,
      extractedTextNonce,
      textFormat,
      extractionStatus,
      extractionError,
    })
    .returning({ id: documents.id });

  const format: DocFormat = contentType === CONTENT_TYPES.pdf ? "pdf" : "docx";
  return { documentId: row.id, filename, format };
}

export type { DocumentSpec, Section } from "./types";
