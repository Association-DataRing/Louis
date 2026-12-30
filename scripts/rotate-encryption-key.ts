/**
 * Change ENCRYPTION_KEY sans perte : ré-enveloppe la clé de chaque document et
 * re-chiffre les clés de providers, de connecteurs, les en-têtes MCP et les
 * secrets 2FA. Les fichiers du stockage ne bougent pas. Tout ou rien (une
 * transaction).
 *
 * Arrêter l'app avant. Mode d'emploi : docs/security/secret-rotation.md
 *
 *   ENCRYPTION_KEY=<actuelle> NEW_ENCRYPTION_KEY=<nouvelle> \
 *     npx tsx scripts/rotate-encryption-key.ts [--ignorer-illisibles]
 */
import "dotenv/config";
import { eq, isNotNull, like, or } from "drizzle-orm";
import { db } from "../src/db";
import {
  connectorKeys,
  documents,
  mcpServers,
  providerKeys,
  users,
} from "../src/db/schema";
import { decrypt, encrypt, tryDecrypt, type EncryptedBlob } from "../src/lib/crypto";

const oldKey = process.env.ENCRYPTION_KEY ?? "";
const newKey = process.env.NEW_ENCRYPTION_KEY ?? "";
const skipUnreadable = process.argv.includes("--ignorer-illisibles");

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Secret = {
  label: string;
  blob: EncryptedBlob;
  save: (tx: Tx, blob: EncryptedBlob) => Promise<unknown>;
};

async function loadSecrets(tx: Tx): Promise<Secret[]> {
  const [docs, providers, connectors, mcp, accounts] = [
    await tx
      .select({ id: documents.id, encDek: documents.encDek })
      .from(documents)
      .where(isNotNull(documents.encDek))
      .for("update"),
    await tx.select().from(providerKeys).for("update"),
    await tx.select().from(connectorKeys).for("update"),
    await tx
      .select()
      .from(mcpServers)
      .where(isNotNull(mcpServers.headersCiphertext))
      .for("update"),
    // Un secret 2FA d'avant le chiffrement est en clair, donc sans accolade.
    await tx
      .select({
        id: users.id,
        email: users.email,
        totpSecret: users.totpSecret,
        totpSecretPending: users.totpSecretPending,
      })
      .from(users)
      .where(or(like(users.totpSecret, "{%"), like(users.totpSecretPending, "{%")))
      .for("update"),
  ];
  return [
    ...docs.map((d) => ({
      label: `document ${d.id}`,
      blob: JSON.parse(d.encDek!) as EncryptedBlob,
      save: (t: Tx, b: EncryptedBlob) =>
        t
          .update(documents)
          .set({ encDek: JSON.stringify(b) })
          .where(eq(documents.id, d.id)),
    })),
    ...providers.map((k) => ({
      label: `clé provider ${k.id}`,
      blob: { ciphertext: k.apiKeyCiphertext, iv: k.apiKeyIv, tag: k.apiKeyTag },
      save: (t: Tx, b: EncryptedBlob) =>
        t
          .update(providerKeys)
          .set({ apiKeyCiphertext: b.ciphertext, apiKeyIv: b.iv, apiKeyTag: b.tag })
          .where(eq(providerKeys.id, k.id)),
    })),
    ...connectors.map((k) => ({
      label: `connecteur ${k.id}`,
      blob: {
        ciphertext: k.credentialsCiphertext,
        iv: k.credentialsIv,
        tag: k.credentialsTag,
      },
      save: (t: Tx, b: EncryptedBlob) =>
        t
          .update(connectorKeys)
          .set({
            credentialsCiphertext: b.ciphertext,
            credentialsIv: b.iv,
            credentialsTag: b.tag,
          })
          .where(eq(connectorKeys.id, k.id)),
    })),
    ...mcp.map((s) => ({
      label: `serveur MCP ${s.id}`,
      blob: {
        ciphertext: s.headersCiphertext!,
        iv: s.headersIv!,
        tag: s.headersTag!,
      },
      save: (t: Tx, b: EncryptedBlob) =>
        t
          .update(mcpServers)
          .set({ headersCiphertext: b.ciphertext, headersIv: b.iv, headersTag: b.tag })
          .where(eq(mcpServers.id, s.id)),
    })),
    ...accounts.flatMap((u) =>
      (["totpSecret", "totpSecretPending"] as const)
        .filter((column) => u[column]?.startsWith("{"))
        .map((column) => ({
          label: `2FA de ${u.email}`,
          blob: JSON.parse(u[column]!) as EncryptedBlob,
          save: (t: Tx, b: EncryptedBlob) =>
            t
              .update(users)
              .set({ [column]: JSON.stringify(b) })
              .where(eq(users.id, u.id)),
        }))
    ),
  ];
}

async function main() {
  if (newKey.length < 16 || newKey === oldKey) {
    throw new Error("NEW_ENCRYPTION_KEY absente, trop courte ou identique à l'actuelle.");
  }
  const count = await db.transaction(async (tx) => {
    const secrets = await loadSecrets(tx);

    // crypto.ts lit ENCRYPTION_KEY à chaque appel : tout lire avec l'ancienne
    // clé, puis tout écrire avec la nouvelle.
    const readable: { secret: Secret; plain: string }[] = [];
    const unreadable: string[] = [];
    for (const secret of secrets) {
      const r = tryDecrypt(secret.blob);
      if (r.ok) readable.push({ secret, plain: r.value });
      else unreadable.push(secret.label);
    }
    if (unreadable.length > 0) {
      console.error(
        `Illisibles avec la clé actuelle :\n  ${unreadable.join("\n  ")}`
      );
      if (!skipUnreadable) {
        throw new Error(
          "Vérifiez ENCRYPTION_KEY. Pour laisser ces éléments tels quels : --ignorer-illisibles."
        );
      }
    }

    process.env.ENCRYPTION_KEY = newKey;
    for (const { secret, plain } of readable) {
      const blob = encrypt(plain);
      if (decrypt(blob) !== plain) throw new Error(`Relecture échouée : ${secret.label}`);
      await secret.save(tx, blob);
    }
    return readable.length;
  });
  console.log(
    `${count} secret(s) re-chiffré(s). Mettez la nouvelle clé dans .env avant de relancer Louis.`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(
    "Rotation annulée, rien n'a été modifié :",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
