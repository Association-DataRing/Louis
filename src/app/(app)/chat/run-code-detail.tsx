"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import { toolResultOk, unwrapToolResult } from "@/lib/ai/tool-result";

hljs.registerLanguage("python", python);

type RunCodeResult = {
  stdout?: string;
  refused?: { name: string; reason: string }[];
};

/** Détail d'un appel run_code : le script exécuté, puis ce qu'il a rendu. */
export function RunCodeDetail({
  input,
  output,
}: {
  input?: unknown;
  output?: unknown;
}) {
  const t = useTranslations("chat");
  const rawCode = (input as { code?: unknown } | undefined)?.code;
  const code = typeof rawCode === "string" ? rawCode : "";
  // highlight.js échappe le code : aucune balise du script n'est interprétée.
  const highlighted = useMemo(
    () => hljs.highlight(code, { language: "python" }).value,
    [code]
  );
  const { error } = toolResultOk(output);
  const data = unwrapToolResult<RunCodeResult>(output);
  const result = [
    error,
    data?.stdout,
    ...(data?.refused ?? []).map((r) => `${r.name} : ${r.reason}`),
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div className="w-full overflow-hidden rounded-lg border border-border bg-muted/30">
      <p className="border-b border-border/60 px-3 py-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
        {t("runCode.code")}
      </p>
      <pre className="hljs max-h-80 overflow-auto bg-transparent px-3 py-2 text-xs">
        <code dangerouslySetInnerHTML={{ __html: highlighted }} />
      </pre>
      {result && (
        <>
          <p className="border-y border-border/60 px-3 py-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
            {t("runCode.result")}
          </p>
          <pre
            className={`max-h-60 overflow-auto whitespace-pre-wrap break-words px-3 py-2 text-xs ${error ? "text-destructive" : ""}`}
          >
            {result}
          </pre>
        </>
      )}
    </div>
  );
}
