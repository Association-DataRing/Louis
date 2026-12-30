/**
 * Rastérisation des pages d'un PDF en images PNG, via pdfjs + @napi-rs/canvas.
 * Partagé par les moteurs OCR qui travaillent sur des images : Tesseract local
 * (cf. tesseract.ts) et OCR par modèle de vision (cf. vision-llm.ts).
 */

const RASTER_SCALE = 2; // 2× → ~150–200 DPI : bon compromis qualité OCR / temps
const MAX_PAGES = 50; // garde-fou : l'OCR par image est coûteux, on borne
// Une page aux dimensions démesurées épuiserait la mémoire (4 octets par pixel).
const MAX_SIDE_PX = 5_000;

/** Par appel : un fournisseur muet bloquerait sinon l'import sans fin. */
export const OCR_TIMEOUT_MS = 180_000;

/** `notice` : avertissement si une partie du document n'a pas été lue. */
export type OcrText = { text: string; notice: string | null };

/**
 * Rastérise les pages d'un PDF en buffers PNG. `notice` : des pages manquent, à
 * dire en tête du texte reconnu (cf. ocrPdf).
 */
export async function rasterizePdf(
  buffer: Buffer
): Promise<{ images: Buffer[]; notice: string | null }> {
  const canvasMod = await import("@napi-rs/canvas");
  const { createCanvas } = canvasMod;

  // pdfjs construit des Path2D/DOMMatrix au rendu ; sans ces globals il utilise
  // des classes incompatibles avec le contexte @napi-rs/canvas (ctx.clip lève
  // « Value is none of these types String, Path »). On les aligne AVANT
  // d'importer pdfjs pour qu'ils partagent les mêmes implémentations.
  const g = globalThis as unknown as Record<string, unknown>;
  g.DOMMatrix ??= canvasMod.DOMMatrix;
  g.Path2D ??= canvasMod.Path2D;
  g.ImageData ??= canvasMod.ImageData;

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;

  const images: Buffer[] = [];
  const total = doc.numPages;
  try {
    const count = Math.min(total, MAX_PAGES);
    for (let p = 1; p <= count; p++) {
      const page = await doc.getPage(p);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: Math.min(RASTER_SCALE, MAX_SIDE_PX / Math.max(width, height)),
      });
      const canvas = createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height)
      );
      const ctx = canvas.getContext("2d");
      await page.render({
        // @napi-rs/canvas implémente l'API Canvas standard attendue par pdfjs.
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
        canvas: canvas as unknown as HTMLCanvasElement,
      }).promise;
      images.push(canvas.toBuffer("image/png"));
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return {
    images,
    notice:
      total > MAX_PAGES
        ? `[⚠️ Document numérisé de ${total} pages : seules les ${MAX_PAGES} premières ont été lues. Les pages suivantes sont absentes de ce texte.]`
        : null,
  };
}
