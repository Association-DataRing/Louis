"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import {
  IconX,
  IconFileText,
  IconFile,
  IconAlertTriangle,
  IconDownload,
  IconPencil,
  IconEye,
  IconDeviceFloppy,
} from "@tabler/icons-react";
import { IconMarkdown } from "@tabler/icons-react";
import { Spinner } from "@/components/ui/spinner";
import { DocxView } from "./docx-view";
import { MarkdownDocView } from "./markdown-doc-view";
import { DocEditor, type DocEditorHandle } from "./doc-editor";

// PdfView importe pdfjs qui touche DOMMatrix / window au module-eval —
// donc browser-only. Dynamic import ssr:false évite « DOMMatrix is not
// defined » au rendu serveur de la route /chat.
const PdfView = dynamic(() => import("./pdf-view").then((m) => m.PdfView), {
  ssr: false,
  loading: () => (
    <div className="flex-1 flex items-center justify-center">
      <Spinner className="size-5" />
    </div>
  ),
});

const DOCX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type DocPreview = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  version: number;
  extractedText: string | null;
  textFormat: string;
  extractionStatus: string;
  hasPdfPreview: boolean;
};

type Props = {
  documentId: string;
  /** Citation cliquée — passé aux vues d'aperçu pour scroll/highlight. */
  targetText?: string;
  onClose: () => void;
  /** Bascule le panneau sur un autre document (ex : nouvelle version au save). */
  onReplace?: (documentId: string) => void;
  /** Pilote l'animation de sortie : le parent démonte après l'anim. */
  closing?: boolean;
  /** Tenue à vrai tant que des modifications ne sont pas enregistrées : le
   * parent demande confirmation avant de démonter le panneau. */
  dirtyRef: RefObject<boolean>;
};

export function DocPanel({
  documentId,
  targetText,
  onClose,
  onReplace,
  closing,
  dirtyRef,
}: Props) {
  const t = useTranslations("chat");
  const [doc, setDoc] = useState<DocPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Une citation cliquée ouvre en aperçu (highlight/scroll y fonctionnent) ;
  // sinon on ouvre directement en édition.
  const [mode, setMode] = useState<"edit" | "preview">(
    targetText ? "preview" : "edit"
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const editorRef = useRef<DocEditorHandle>(null);

  // Modifications non enregistrées : prévenir aussi quand on quitte la page,
  // par un lien de l'application ou en fermant l'onglet.
  useEffect(() => {
    dirtyRef.current = dirty;
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onLinkClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (link.hasAttribute("target") || link.hasAttribute("download")) return;
      if (window.confirm(t("docPanel.confirmDiscard"))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onLinkClick, true);
    return () => {
      dirtyRef.current = false;
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onLinkClick, true);
    };
  }, [dirty, dirtyRef, t]);

  // PDF : bascule entre l'aperçu visuel fidèle (PdfView) et le Markdown
  // canonique (ce que l'IA voit réellement). Une citation cliquée ouvre sur
  // l'aperçu PDF, où le highlight ciblé est le plus précis.
  const [pdfView, setPdfView] = useState<"pdf" | "markdown">("pdf");

  // Le parent passe key={documentId} → ce composant remount sur changement
  // de document, useState repart frais. Pas besoin de reset manuel ici.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/documents/${documentId}/preview`)
      .then(async (r) => {
        if (!r.ok) throw new Error(await r.text());
        return r.json() as Promise<DocPreview>;
      })
      .then((d) => {
        if (cancelled) return;
        setDoc(d);
        setLoading(false);
        // Un PDF n'est pas éditable → on force l'aperçu.
        if (d.contentType !== DOCX_MEDIA_TYPE) setMode("preview");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : t("docPanel.loadError"));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [documentId, t]);

  const isPdf = doc?.contentType === "application/pdf";
  const isDocx = doc?.contentType === DOCX_MEDIA_TYPE;
  const isImage = doc?.contentType.startsWith("image/") ?? false;
  const editing = isDocx && mode === "edit";
  const Icon = isPdf ? IconFileText : IconFile;

  async function handleSave() {
    const json = editorRef.current?.getJSON();
    if (!json) return;
    setSaving(true);
    setSaveError(null);
    try {
      const r = await fetch(`/api/documents/${documentId}/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc: json }),
      });
      if (!r.ok) throw new Error(await r.text());
      const { documentId: newId } = (await r.json()) as { documentId: string };
      setDirty(false);
      // Bascule sur la nouvelle version (remount du panneau).
      if (onReplace) onReplace(newId);
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : t("docPanel.saveError")
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <aside
      className={`flex h-full shrink-0 flex-col border-l border-border bg-card/40 w-3/5 max-w-[760px] max-lg:fixed max-lg:inset-0 max-lg:z-50 max-lg:w-full max-lg:max-w-none max-lg:bg-background ${
        closing
          ? "motion-safe:animate-out motion-safe:fade-out-0 motion-safe:slide-out-to-right-6 motion-safe:duration-200"
          : "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-6 motion-safe:duration-300 motion-safe:ease-out"
      }`}
      role="region"
      aria-label={t("docPanel.regionAria")}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 h-[52px] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Icon className="size-4 text-muted-foreground shrink-0" />
          <span className="text-sm font-medium truncate">
            {doc?.filename ?? t("docPanel.loading")}
          </span>
          {doc && doc.version > 1 && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              v{doc.version}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Toggle Éditer / Aperçu — uniquement pour les .docx. */}
          {isDocx && (
            <button
              onClick={() => setMode(editing ? "preview" : "edit")}
              className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title={editing ? t("docPanel.previewTitle") : t("docPanel.editTitle")}
            >
              {editing ? (
                <>
                  <IconEye className="size-4" />
                  {t("docPanel.preview")}
                </>
              ) : (
                <>
                  <IconPencil className="size-4" />
                  {t("docPanel.edit")}
                </>
              )}
            </button>
          )}

          {/* Toggle Aperçu PDF / Markdown — pour les PDF (le Markdown est la
              représentation canonique : RAG, prompt, analyses). */}
          {isPdf && doc?.extractedText && (
            <button
              onClick={() =>
                setPdfView(pdfView === "pdf" ? "markdown" : "pdf")
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title={
                pdfView === "pdf"
                  ? t("docPanel.viewMarkdownTitle")
                  : t("docPanel.backToPdfTitle")
              }
            >
              {pdfView === "pdf" ? (
                <>
                  <IconMarkdown className="size-4" />
                  {t("docPanel.markdown")}
                </>
              ) : (
                <>
                  <IconEye className="size-4" />
                  {t("docPanel.pdfPreview")}
                </>
              )}
            </button>
          )}

          {/* Enregistrer — visible en édition. */}
          {editing && (
            <button
              onClick={handleSave}
              disabled={!dirty || saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity disabled:opacity-40"
              title={t("docPanel.saveAsVersion")}
            >
              {saving ? (
                <Spinner className="size-3.5" />
              ) : (
                <IconDeviceFloppy className="size-4" />
              )}
              {t("docPanel.save")}
            </button>
          )}

          {doc && (
            <a
              href={`/api/documents/${documentId}/file?download=1`}
              download={doc.filename}
              className="size-9 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title={t("docPanel.download")}
              aria-label={t("docPanel.download")}
            >
              <IconDownload className="size-4" />
            </a>
          )}
          <button
            onClick={onClose}
            className="size-9 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            aria-label={t("docPanel.closeDoc")}
          >
            <IconX className="size-4" />
          </button>
        </div>
      </header>

      {saveError && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <IconAlertTriangle className="size-4 shrink-0 mt-0.5" />
          <span>{saveError}</span>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {loading && (
          <div className="flex-1 flex items-center justify-center">
            <Spinner className="size-5" />
          </div>
        )}
        {error && (
          <div className="mx-5 my-4 flex items-start gap-2 rounded-md bg-destructive/10 border border-destructive/30 px-3 py-2 text-sm text-destructive">
            <IconAlertTriangle className="size-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Édition WYSIWYG (.docx). Masquée, pas démontée, pendant l'aperçu
            tant qu'elle porte des modifications non enregistrées. */}
        {!loading && !error && isDocx && (editing || dirty) && (
          <div className={editing ? "contents" : "hidden"}>
            <DocEditor
              ref={editorRef}
              documentId={documentId}
              onDirtyChange={setDirty}
            />
          </div>
        )}
        {dirty && !editing && (
          <p className="shrink-0 border-b border-border bg-muted px-4 py-2 text-xs text-foreground">
            {t("docPanel.previewUnsaved")}
          </p>
        )}

        {/* Aperçu fidèle. */}
        {!loading && !error && doc && !editing && isPdf && pdfView === "pdf" && (
          // PdfView (react-pdf custom) plutôt qu'un iframe : la toolbar
          // de pdf.js / Firefox n'est pas masquable via #toolbar=0,
          // donc on rend nous-mêmes la page avec une navigation propre.
          <PdfView
            fileUrl={`/api/documents/${documentId}/file`}
            targetText={targetText}
          />
        )}
        {/* Markdown canonique du PDF (conversion locale ou OCR). */}
        {!loading &&
          !error &&
          doc &&
          !editing &&
          isPdf &&
          pdfView === "markdown" && (
            <MarkdownDocView
              markdown={doc.extractedText ?? t("docPanel.noExtractedText")}
              targetText={targetText}
            />
          )}
        {!loading && !error && doc && !editing && !isPdf && doc.hasPdfPreview && (
          // Docs générés par Louis : un PDF preview a été produit via
          // LibreOffice (Gotenberg) au moment de la génération. Vraie
          // pagination A4 type Word, rendu via react-pdf (sans toolbar
          // browser parasite).
          <PdfView fileUrl={`/api/documents/${documentId}/preview-pdf`} />
        )}
        {!loading &&
          !error &&
          doc &&
          !editing &&
          isDocx &&
          !doc.hasPdfPreview && (
            // Uploads users : leurs DOCX viennent de Word/Pages avec les
            // sauts de page pré-calculés (lastRenderedPageBreak), donc
            // docx-preview affiche la pagination correctement.
            <DocxView documentId={documentId} targetText={targetText} />
          )}
        {!loading && !error && doc && isImage && (
          <div className="flex-1 overflow-auto p-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- fichier privé, servi par une route authentifiée */}
            <img
              src={`/api/documents/${documentId}/file`}
              alt={doc.filename}
              className="mx-auto max-w-full rounded-md border border-border bg-white"
            />
          </div>
        )}
        {!loading &&
          !error &&
          doc &&
          !isPdf &&
          !isDocx &&
          !isImage &&
          !doc.hasPdfPreview && (
            <pre className="flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-xs">
              {doc.extractedText ?? t("docPanel.noPreview")}
            </pre>
          )}
      </div>

      <footer className="border-t border-border px-4 py-2 text-[10px] text-muted-foreground shrink-0">
        {editing
          ? t("docPanel.footerEditing")
          : isPdf
            ? pdfView === "markdown"
              ? t("docPanel.footerMarkdown")
              : t("docPanel.footerPdf")
            : isDocx
              ? doc?.hasPdfPreview
                ? t("docPanel.footerLibreOffice")
                : t("docPanel.footerDocx")
              : doc?.hasPdfPreview
                ? t("docPanel.footerOffice")
                : doc?.filename}
      </footer>
    </aside>
  );
}
