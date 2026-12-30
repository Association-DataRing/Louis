import { defaultUrlTransform } from "react-markdown";

// Escape les caractères regex spéciaux pour un littéral sûr.
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Blocs de code (même non refermés, en cours de flux) et code en ligne : un
// lien markdown y serait affiché littéralement.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;

/**
 * Détecte les mentions de noms de fichiers dans le texte de l'assistant et
 * les transforme en liens markdown protocole `louis-doc:<id>`. Le component
 * `a` custom de ReactMarkdown intercepte ces liens et les rend comme
 * boutons cliquables qui ouvrent le DocPanel.
 *
 * Utile parce que les tool calls (search_documents) ne sont pas persistés
 * en DB : au rechargement d'une conversation, seul le texte reste. Les
 * mentions de filename sont la trace la plus robuste qu'on peut récupérer.
 */
export function linkifyDocMentions(
  raw: string,
  docs: { id: string; filename: string }[]
): string {
  if (!docs.length) return raw;
  // À nom égal (versions d'un même document), la première de la liste, la plus
  // récente, l'emporte : sans ça l'étape 1 réécrivait le lien vers l'ancienne.
  const byName = new Map<string, string>();
  for (const d of docs) {
    if (d.filename && !byName.has(d.filename)) byName.set(d.filename, d.id);
  }
  // Tri par longueur décroissante : on traite d'abord les filenames longs
  // pour éviter qu'un fichier "rapport.pdf" cannibalise "rapport_v2.pdf".
  const sorted = [...byName].sort(([a], [b]) => b.length - a.length);
  return raw
    .split(CODE)
    .map((segment, i) => {
      // split() avec un groupe capturant : les segments impairs sont du code.
      if (i % 2 === 1) return segment;
      let out = segment;
      for (const [filename, id] of sorted) {
        const fn = escapeRegex(filename);
        // 1) Lien markdown EXPLICITE du modèle [filename](url) → on réécrit le
        //    href vers louis-doc: pour ouvrir le panneau (au lieu de naviguer
        //    vers une URL souvent erronée). Couvre aussi les conversations
        //    rechargées, où les tool parts ne sont plus là pour rendre la carte.
        out = out.replace(
          new RegExp(`\\[(${fn})\\]\\([^)]*\\)`, "g"),
          `[$1](louis-doc:${id})`
        );
        // 2) Mention BRUTE du filename (hors lien) → rendue cliquable. On exclut
        //    le texte déjà dans un lien (?<!\[ … ?!\]) pour ne pas ré-emballer ce
        //    que l'étape 1 vient de produire.
        out = out.replace(
          new RegExp(`(?<!\\]\\()(?<!\\[)(${fn})(?!\\))(?!\\])`, "g"),
          `[$1](louis-doc:${id})`
        );
      }
      return out;
    })
    .join("");
}

const DOC_URL = /^louis-doc:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Le filtre par défaut de react-markdown vide les href `louis-doc:`. Seul un
 * identifiant de document passe : il finit dans l'URL d'une requête, et le
 * modèle, donc un document piégé, peut écrire ce lien lui-même.
 */
export function docUrlTransform(url: string): string {
  return DOC_URL.test(url) ? url : defaultUrlTransform(url);
}
