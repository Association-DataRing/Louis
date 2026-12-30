import { deleteObject } from "@/lib/storage";
import { log } from "@/lib/log";

/**
 * Efface du stockage les fichiers et aperçus de documents déjà supprimés en
 * base. La base fait foi : un fichier déjà absent ou un stockage en panne ne
 * bloque pas la suppression, mais laisse une trace.
 */
export async function deleteDocumentFiles(
  docs: { storageKey: string; previewStorageKey: string | null }[]
): Promise<void> {
  const keys = docs
    .flatMap((d) => [d.storageKey, d.previewStorageKey])
    .filter((k): k is string => k !== null)
    // Original en clair que encrypt-backfill n'a pas encore supprimé.
    .flatMap((k) => (k.endsWith(".enc") ? [k, k.slice(0, -4)] : [k]));
  for (const r of await Promise.allSettled(keys.map((k) => deleteObject(k)))) {
    if (r.status === "rejected") {
      log.warn("documents", "fichier non supprimé du stockage", {
        error: r.reason instanceof Error ? r.reason.message : r.reason,
      });
    }
  }
}
