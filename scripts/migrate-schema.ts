/**
 * Applique le schéma Drizzle à la base (service `migrate` de la production).
 *
 * Remplace `drizzle-kit push --force`, qui vide une table sans prévenir pour y
 * ajouter une colonne obligatoire, supprime les colonnes absentes du schéma, et
 * sort en code 0 même quand une instruction échoue. Ici : refus de tout
 * changement destructeur, une seule transaction, code 1 au moindre échec.
 */
import "dotenv/config";
import { and, isNotNull, isNull, sql } from "drizzle-orm";
import { pushSchema } from "drizzle-kit/api";
import { db } from "../src/db";
import * as schema from "../src/db/schema";
import { embeddingModelId } from "../src/lib/rag/embedding-model";

const DESTRUCTIVE = /\b(TRUNCATE|DROP\s+(TABLE|COLUMN|SCHEMA|TYPE))\b/i;

// drizzle-kit appelle parfois process.exit(0) lui-même, sur une question
// interactive par exemple : sans ce garde, l'app démarrerait sur l'ancien schéma.
let done = false;
process.on("exit", () => {
  if (!done) process.exitCode = 1;
});

async function main() {
  // pushSchema attend la forme { rows } de node-postgres.
  const adapter = {
    execute: async (query: Parameters<typeof db.execute>[0]) => ({
      rows: await db.execute(query),
    }),
  };
  const { statementsToExecute: statements } = await pushSchema(
    schema,
    adapter as unknown as Parameters<typeof pushSchema>[1]
  );

  const destructive = statements.filter((s) => DESTRUCTIVE.test(s));
  if (
    destructive.length > 0 &&
    process.env.LOUIS_ALLOW_DESTRUCTIVE_MIGRATION !== "1"
  ) {
    console.error(
      [
        "Mise à jour arrêtée : elle effacerait des données. Rien n'a été modifié.",
        ...destructive.map((s) => `  ${s}`),
        "Cause fréquente : une version de Louis plus ancienne que la base. Reprenez la version la plus récente.",
        "Pour passer outre, après une sauvegarde complète : LOUIS_ALLOW_DESTRUCTIVE_MIGRATION=1.",
      ].join("\n")
    );
    process.exit(1);
  }

  await db.transaction(async (tx) => {
    for (const s of statements) await tx.execute(sql.raw(s));
    // Jusqu'à la 0.3.0, le modèle d'embedding n'était pas noté. C'est celui du
    // .env ; sans cela, la recherche écarterait tout ce qui est déjà indexé.
    for (const table of [schema.documentChunks, schema.messageChunks])
      await tx
        .update(table)
        .set({ embeddingModel: embeddingModelId() })
        .where(and(isNull(table.embeddingModel), isNotNull(table.embedding)));
  });
  console.log(`Schéma à jour (${statements.length} instruction(s) appliquée(s)).`);
  done = true;
  process.exit(0);
}

main().catch((err) => {
  console.error("Mise à jour du schéma échouée, rien n'a été modifié :", err);
  process.exit(1);
});
