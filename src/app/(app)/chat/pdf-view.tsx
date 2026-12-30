"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Document,
  Page,
  pdfjs,
  type DocumentProps,
  type PageProps,
} from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { Spinner } from "@/components/ui/spinner";
import { findNormalizedAdaptive } from "@/lib/text-highlight";

// Worker servi localement par /api/pdf-worker (pas de CDN tiers).
// Query param avec la version pdfjs runtime → l'URL change quand on
// upgrade react-pdf, donc plus de risque qu'un worker périmé en cache
// navigateur (avec une autre version d'API) ne soit réutilisé.
pdfjs.GlobalWorkerOptions.workerSrc = `/api/pdf-worker?v=${pdfjs.version}`;

type Props = {
  fileUrl: string;
  targetText?: string;
};

export function PdfView({ fileUrl, targetText }: Props) {
  const t = useTranslations("chat");
  const [numPages, setNumPages] = useState<number | null>(null);
  const [width, setWidth] = useState(380);
  const [error, setError] = useState<string | null>(null);
  // Hauteur / largeur de la 1re page : taille provisoire des pages pas encore
  // dessinées (A4 par défaut).
  const [ratio, setRatio] = useState(Math.SQRT2);
  const [targetPage, setTargetPage] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const needle = (targetText ?? "").trim();
  // Un extrait RAG commence souvent au milieu d'une phrase : on essaie ses
  // lignes dans l'ordre (la 2e est en général un paragraphe entier) plutôt
  // que le seul début du chunk. Même logique que la vue DOCX.
  const needleLines = useMemo(
    () =>
      needle
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 8)
        .slice(0, 6),
    [needle]
  );

  // Resize observer pour adapter la largeur de la page au panneau.
  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const update = () => setWidth(Math.max(200, el.clientWidth - 16));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const findNeedle = useCallback(
    (str: string): [number, number] | null => {
      for (const line of needleLines) {
        const range = findNormalizedAdaptive(str, line);
        if (range) return range;
      }
      return null;
    },
    [needleLines]
  );

  // Seules les pages proches de l'écran sont dessinées : la page de la citation
  // se cherche donc dans le texte du PDF, pas dans le DOM.
  const onDocumentLoad = useCallback<
    NonNullable<DocumentProps["onLoadSuccess"]>
  >(
    async (doc) => {
      setNumPages(doc.numPages);
      try {
        const { width, height } = (await doc.getPage(1)).getViewport({
          scale: 1,
        });
        setRatio(height / width);
        if (needleLines.length === 0) return;
        for (let n = 1; n <= doc.numPages; n++) {
          const { items } = await (await doc.getPage(n)).getTextContent();
          if (items.some((it) => "str" in it && findNeedle(it.str))) {
            setTargetPage(n);
            return;
          }
        }
      } catch {
        // Panneau fermé pendant la recherche : le document est détruit.
      }
    },
    [needleLines, findNeedle]
  );

  // Wrap le segment de texte qui contient le needle. Utilise findNormalized
  // pour gérer la divergence NFC/NFD entre la sortie pdfjs et le texte LLM.
  const textRenderer = useCallback(
    ({ str }: { str: string }) => {
      const range = findNeedle(str);
      if (!range) return escapeHtml(str);
      const [start, end] = range;
      const before = str.slice(0, start);
      const match = str.slice(start, end);
      const after = str.slice(end);
      return `${escapeHtml(before)}<mark class="louis-highlight">${escapeHtml(match)}</mark>${escapeHtml(after)}`;
    },
    [findNeedle]
  );

  return (
    <div className="flex flex-col h-full">
      <div
        ref={containerRef}
        data-pdf-scroll
        className="flex-1 overflow-y-auto bg-muted/30 px-2 py-3 flex flex-col items-center gap-3"
      >
        <Document
          file={fileUrl}
          onLoadSuccess={onDocumentLoad}
          onLoadError={(e) => setError(e.message)}
          loading={
            <div className="flex items-center justify-center h-40">
              <Spinner className="size-5" />
            </div>
          }
          error={
            <div className="text-sm text-destructive p-4">
              {t("docPanel.loadPdfError")}
            </div>
          }
        >
          {numPages !== null &&
            Array.from({ length: numPages }, (_, i) => (
              <LazyPage
                key={i + 1}
                pageNumber={i + 1}
                width={width}
                ratio={ratio}
                isTarget={targetPage === i + 1}
                customTextRenderer={textRenderer}
              />
            ))}
        </Document>
      </div>

      {error && (
        <div className="border-t border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}
    </div>
  );
}

/**
 * Page dessinée seulement à proximité de l'écran (un canvas pèse une dizaine de
 * Mo : un PDF de plusieurs centaines de pages faisait planter l'onglet), et
 * remplacée ailleurs par un cadre vide de même taille.
 */
function LazyPage({
  pageNumber,
  width,
  ratio,
  isTarget,
  customTextRenderer,
}: {
  pageNumber: number;
  width: number;
  ratio: number;
  /** Page de la citation : on y défile, puis sur le passage surligné. */
  isTarget: boolean;
  customTextRenderer: PageProps["customTextRenderer"];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ownRatio, setOwnRatio] = useState<number | null>(null);
  const scrolledToMark = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => setNear(entries[entries.length - 1].isIntersecting),
      { root: el.closest("[data-pdf-scroll]"), rootMargin: "1500px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (isTarget) ref.current?.scrollIntoView({ block: "start" });
  }, [isTarget]);

  // Le surlignage n'existe qu'une fois la couche de texte posée.
  const scrollToMark = useCallback(() => {
    if (!isTarget || scrolledToMark.current) return;
    const mark = ref.current?.querySelector("mark.louis-highlight");
    if (!mark) return;
    scrolledToMark.current = true;
    mark.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [isTarget]);

  // La page visée peut avoir été dessinée avant d'être identifiée.
  useEffect(scrollToMark, [scrollToMark]);

  return (
    <div
      ref={ref}
      style={{ width, minHeight: width * (ownRatio ?? ratio) }}
      className="shadow-sm bg-white mb-3 last:mb-0"
    >
      {near && (
        <Page
          pageNumber={pageNumber}
          width={width}
          loading=""
          customTextRenderer={customTextRenderer}
          renderAnnotationLayer={false}
          onLoadSuccess={(page) =>
            setOwnRatio(page.originalHeight / page.originalWidth)
          }
          onRenderTextLayerSuccess={scrollToMark}
        />
      )}
    </div>
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
