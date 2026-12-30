"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Lisse l'affichage d'un texte streamé. Les chunks SSE arrivent par
 * rafales (le serveur tokenize au cm, le réseau bufferise, le client
 * re-render par lots) — visuellement ça donne des « sauts » de plusieurs
 * dizaines de caractères, pas une frappe continue.
 *
 * Le hook maintient un buffer entre `text` (la cible) et le texte
 * affiché, puis draine N caractères par frame d'animation pour suivre
 * le rythme du stream à 60fps. Une cible de débit `cps` (chars/sec) fixe
 * la vitesse minimale ; quand le delta s'accumule beaucoup (rafale
 * réseau, ou stream qui se termine), on accélère automatiquement pour
 * rattraper.
 *
 * Le buffer se vide instantanément si le texte se raccourcit (regenerate,
 * edit) ou si `done=true` (stream fini, plus la peine de tenir le débit).
 */
export function useSmoothText(
  text: string,
  options: {
    /** Débit cible en caractères par seconde quand le stream est régulier. Défaut 90. */
    cps?: number;
    /** Si true, vide le buffer instantanément (fin de stream). Défaut false. */
    done?: boolean;
  } = {}
): string {
  const { cps = 90, done = false } = options;
  const [displayed, setDisplayed] = useState(text);
  const displayedRef = useRef(text);
  const lastFrameRef = useRef<number | null>(null);

  // La boucle ne tourne que tant qu'il reste du texte à afficher, et repart au
  // prochain changement de `text`. Elle ne doit jamais tourner à vide : un long
  // fil en monte une par message.
  useEffect(() => {
    if (displayedRef.current === text) return;
    let rafId: number;

    const show = (next: string) => {
      displayedRef.current = next;
      setDisplayed(next);
    };

    const tick = (now: number) => {
      const current = displayedRef.current;

      // Stream fini, ou nouvelle cible plus courte ou divergente (regenerate,
      // edit message) : on saute directement à la cible, pas de rewind visuel.
      if (done || !text.startsWith(current)) {
        show(text);
        lastFrameRef.current = null;
        return;
      }

      const remaining = text.length - current.length;
      const dt = Math.max(0, now - (lastFrameRef.current ?? now));
      // Débit normal proportionnel au dt + accélération automatique
      // si le buffer enfle (rafale réseau), sinon le texte déjà
      // arrivé prendrait des secondes à finir de s'afficher.
      const baseChars = Math.max(1, Math.round((cps * dt) / 1000));
      const catchupFactor = Math.min(8, Math.ceil(remaining / 40));
      const chars = Math.min(remaining, baseChars * catchupFactor);
      show(text.slice(0, current.length + chars));

      if (chars === remaining) {
        lastFrameRef.current = null;
        return;
      }
      lastFrameRef.current = now;
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [text, done, cps]);

  return displayed;
}
