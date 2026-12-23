import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents } from "@/db/schema";
import { fetchDocumentBytes } from "@/lib/document-crypto";
import { userCanAccessDocument } from "@/lib/projects/access";

type Params = { id: string };

// Seuls types affichés dans l'onglet. Tout le reste (text/html surtout) est
// téléchargé : ouvert depuis notre origine, il exécuterait son script dans la
// session de l'utilisateur.
const INLINE_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/plain",
]);

/**
 * Sert le binaire d'un document de l'utilisateur.
 *
 * - `?download=1` → Content-Disposition attachment (force le download)
 * - sinon → inline pour INLINE_TYPES, attachment pour les autres types
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<Params> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }
  const userId = session.user.id;
  const { id } = await params;
  const url = new URL(req.url);
  const forceDownload = url.searchParams.get("download") === "1";

  const [doc] = await db
    .select({
      filename: documents.filename,
      contentType: documents.contentType,
      storageKey: documents.storageKey,
      encDek: documents.encDek,
      dekNonce: documents.dekNonce,
    })
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1);

  // Accès : propriétaire ou collaborateur d'un projet contenant le document.
  if (!doc || !(await userCanAccessDocument(userId, id))) {
    return new Response("Not found", { status: 404 });
  }

  let bytes: Buffer;
  try {
    bytes = await fetchDocumentBytes(doc);
  } catch {
    return new Response("Storage error", { status: 500 });
  }

  // Strict sanitization du filename ASCII de fallback : retire tout caractère
  // qui pourrait briser le header HTTP (CR/LF/quote/backslash) ou être
  // ambigu pour un browser. Le vrai nom UTF-8 est dans filename*= qui supporte
  // tout via percent-encoding.
  const asciiSafeName = doc.filename
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .slice(0, 120) || "file";
  const disposition =
    forceDownload || !INLINE_TYPES.has(doc.contentType)
      ? "attachment"
      : "inline";

  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": doc.contentType,
      "Content-Disposition": `${disposition}; filename="${asciiSafeName}"; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
      "Cache-Control": "private, max-age=60",
    },
  });
}
