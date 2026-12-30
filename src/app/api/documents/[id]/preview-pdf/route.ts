import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents } from "@/db/schema";
import { fetchDocumentBytes } from "@/lib/document-crypto";
import { userCanAccessDocument } from "@/lib/projects/access";

type Params = { id: string };

/**
 * Sert le PDF de preview (rendu LibreOffice du DOCX) en inline, pour
 * iframe natif du DocPanel. Fidèle au rendu Word.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<Params> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }
  const userId = session.user.id;
  const { id } = await params;

  const [doc] = await db
    .select({
      filename: documents.filename,
      previewStorageKey: documents.previewStorageKey,
      previewNonce: documents.previewNonce,
      encDek: documents.encDek,
    })
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1);

  if (
    !doc ||
    !doc.previewStorageKey ||
    !(await userCanAccessDocument(userId, id))
  ) {
    return new Response("Preview PDF non disponible", { status: 404 });
  }

  let bytes: Uint8Array;
  try {
    bytes = await fetchDocumentBytes({
      storageKey: doc.previewStorageKey,
      encDek: doc.encDek,
      dekNonce: doc.previewNonce,
    });
  } catch {
    return new Response("Storage error", { status: 500 });
  }

  // Un en-tête HTTP n'accepte pas tout caractère (« € » par exemple) : le nom
  // passe en percent-encoding.
  const name = encodeURIComponent(doc.filename.replace(/\.[^.]+$/, "") + ".pdf");

  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="apercu.pdf"; filename*=UTF-8''${name}`,
      "Cache-Control": "private, max-age=300",
    },
  });
}
