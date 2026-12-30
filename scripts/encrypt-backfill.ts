/**
 * ADR 0005 Phase 1 — Backfill de chiffrement des documents existants.
 *
 * Usage :
 *   npx tsx scripts/encrypt-backfill.ts [--dry-run] [--batch=50]
 *
 * Chiffre les documents dont enc_dek IS NULL (= non encore chiffrés).
 * Écrit le ciphertext XChaCha20 sous une NOUVELLE clé S3, stocke les champs
 * enc_* en DB, supprime ensuite l'original (une coupure en route ne perd rien), et met extracted_text à null (le texte vit désormais dans
 * enc_extracted_text). Chiffre ensuite les aperçus PDF restés en clair.
 */

import "dotenv/config";
import { and, asc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { db } from "../src/db";
import { documents } from "../src/db/schema";
import { deleteObject, getObjectBytes, uploadObject } from "../src/lib/storage";
import {
  generateDek,
  encryptWithDek,
  unwrapDek,
  wrapDek,
} from "../src/lib/crypto-envelope";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const batchArg = args.find((a) => a.startsWith("--batch="));
const BATCH = batchArg ? parseInt(batchArg.split("=")[1], 10) : 50;

async function run() {
  console.log(`[backfill] démarrage — dry-run=${DRY_RUN} batch=${BATCH}`);

  // Parcours par id croissant : un document en erreur est dépassé, pas repris.
  let lastId: string | undefined;
  let totalOk = 0;
  let totalErr = 0;

  while (true) {
    const batch = await db
      .select({
        id: documents.id,
        storageKey: documents.storageKey,
        contentType: documents.contentType,
        extractedText: documents.extractedText,
      })
      .from(documents)
      .where(
        and(
          isNull(documents.encDek),
          lastId ? gt(documents.id, lastId) : undefined
        )
      )
      .orderBy(asc(documents.id))
      .limit(BATCH);

    if (batch.length === 0) break;

    lastId = batch[batch.length - 1].id;
    for (const doc of batch) {
      try {
        // Télécharger le blob en clair depuis S3
        const rawBytes = Buffer.from(await getObjectBytes(doc.storageKey));

        // Générer DEK + chiffrer
        const dek = await generateDek();
        let encryptedBuffer: Buffer;
        let dekNonce: string;
        let encExtractedText: string | null = null;
        let extractedTextNonce: string | null = null;
        let encDek: string;
        try {
          const encBlob = await encryptWithDek(rawBytes, dek);
          encryptedBuffer = encBlob.ciphertext;
          dekNonce = encBlob.nonce;
          if (doc.extractedText) {
            const encText = await encryptWithDek(
              Buffer.from(doc.extractedText, "utf8"),
              dek
            );
            encExtractedText = encText.ciphertext.toString("base64");
            extractedTextNonce = encText.nonce;
          }
          encDek = wrapDek(dek);
        } finally {
          dek.fill(0);
        }

        if (!DRY_RUN) {
          // La clé de chiffrement n'existe qu'en mémoire jusqu'à la mise à jour
          // en base : écraser l'original avant elle le rendrait illisible.
          const newKey = `${doc.storageKey}.enc`;
          await uploadObject(newKey, encryptedBuffer, doc.contentType);
          await db
            .update(documents)
            .set({
              storageKey: newKey,
              encDek,
              dekNonce,
              encExtractedText,
              extractedTextNonce,
              extractedText: null,
            })
            .where(eq(documents.id, doc.id));
          await deleteObject(doc.storageKey).catch((err) =>
            console.error(
              `[backfill] original en clair non supprimé : ${doc.storageKey}`,
              err
            )
          );
        }

        totalOk++;
        if (totalOk % 10 === 0) {
          console.log(`[backfill] ${totalOk} documents traités (${totalErr} erreurs)`);
        }
      } catch (err) {
        totalErr++;
        console.error(`[backfill] erreur doc ${doc.id}:`, err);
      }
    }
  }

  console.log(
    `[backfill] terminé — ${totalOk} chiffrés, ${totalErr} erreurs${DRY_RUN ? " (DRY RUN — aucune modification)" : ""}`
  );
}

/**
 * Aperçus PDF en clair des documents déjà chiffrés. L'aperçu chiffré prend une
 * nouvelle clé de stockage : une coupure en route laisse l'ancien utilisable.
 */
async function encryptPreviews() {
  const docs = await db
    .select({
      id: documents.id,
      encDek: documents.encDek,
      previewStorageKey: documents.previewStorageKey,
    })
    .from(documents)
    .where(
      and(
        isNotNull(documents.encDek),
        isNotNull(documents.previewStorageKey),
        isNull(documents.previewNonce)
      )
    );
  console.log(`[backfill] ${docs.length} aperçu(s) en clair`);
  if (DRY_RUN) return;

  let errors = 0;
  for (const doc of docs) {
    const oldKey = doc.previewStorageKey!;
    try {
      const plain = Buffer.from(await getObjectBytes(oldKey));
      const dek = unwrapDek(doc.encDek!);
      const enc = await encryptWithDek(plain, dek).finally(() => dek.fill(0));
      const newKey = `${oldKey}.enc`;
      await uploadObject(newKey, enc.ciphertext, "application/pdf");
      await db
        .update(documents)
        .set({ previewStorageKey: newKey, previewNonce: enc.nonce })
        .where(eq(documents.id, doc.id));
      await deleteObject(oldKey);
    } catch (err) {
      errors++;
      console.error(`[backfill] erreur aperçu ${doc.id}:`, err);
    }
  }
  console.log(`[backfill] aperçus : ${docs.length - errors} chiffrés, ${errors} erreurs`);
}

run()
  .then(encryptPreviews)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[backfill] fatal:", err);
    process.exit(1);
  });
