"use client";

import { useEffect, useState } from "react";

/**
 * Recherche côté serveur pendant la saisie : une requête au plus par pause de
 * frappe, réponses périmées ignorées. Renvoie `null` tant que rien n'est arrivé
 * pour `query` : l'appelant affiche alors ce qu'il a déjà.
 *
 * `run` doit être stable. `version` relance la requête quand il change (liste
 * rafraîchie après un renommage, une suppression…), sans vider l'affichage.
 */
export function useServerSearch<T>(
  query: string,
  run: (query: string) => Promise<T>,
  {
    enabled = query.trim() !== "",
    version,
  }: { enabled?: boolean; version?: unknown } = {}
): T | null {
  const [result, setResult] = useState<{ query: string; data: T } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    const timer = setTimeout(() => {
      run(query).then(
        (data) => {
          if (!stale) setResult({ query, data });
        },
        // Hors ligne ou session expirée : l'appelant garde sa liste locale.
        () => {}
      );
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, run, enabled, version]);

  return enabled && result?.query === query ? result.data : null;
}
