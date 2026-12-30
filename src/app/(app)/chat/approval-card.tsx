"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { IconCheck, IconShieldQuestion, IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { toolMeta } from "./tool-meta";

export type ApprovalRequestData = {
  approvalId: string;
  toolName: string;
  input?: unknown;
};

/**
 * Carte d'approbation human-in-the-loop : émise en cours de run quand un
 * outil sensible (édition de document, outil MCP) attend le feu vert de
 * l'utilisateur. La réponse part vers /api/chat/approval qui débloque
 * l'exécution suspendue côté serveur ; le résultat de l'outil arrive ensuite
 * dans le même stream (pill d'outil classique).
 *
 * `isLive` : la carte n'est actionnable que pendant le streaming du message —
 * après coup (timeout, refus, reload), elle n'est qu'un constat.
 */
export function ApprovalCard({
  data,
  isLive,
}: {
  data: ApprovalRequestData;
  isLive: boolean;
}) {
  const t = useTranslations("chat");
  const [state, setState] = useState<
    "pending" | "sending" | "approved" | "denied" | "expired"
  >("pending");
  const [error, setError] = useState<string | null>(null);
  const meta = toolMeta(data.toolName);
  const code = (data.input as { code?: unknown } | null | undefined)?.code;
  const inputPreview =
    data.toolName === "run_code" && typeof code === "string"
      ? code
      : data.input && typeof data.input === "object"
        ? JSON.stringify(data.input, null, 2)
        : null;

  async function respond(approved: boolean) {
    setState("sending");
    setError(null);
    try {
      const res = await fetch("/api/chat/approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId: data.approvalId, approved }),
      });
      if (!res.ok) {
        setError(
          t(res.status === 401 ? "approval.sessionExpired" : "approval.failed")
        );
        setState("pending");
        return;
      }
      // `resolved: false` : la demande avait déjà expiré, rien n'a été approuvé.
      const { resolved } = (await res.json()) as { resolved: boolean };
      setState(!resolved ? "expired" : approved ? "approved" : "denied");
    } catch {
      setError(t("approval.failed"));
      setState("pending");
    }
  }

  const resolved =
    state === "approved" || state === "denied" || state === "expired";
  const actionable = isLive && !resolved;

  return (
    <div
      className={cn(
        "my-2 rounded-xl border px-4 py-3 text-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300",
        resolved || !isLive
          ? "border-border bg-muted/30"
          : "border-warning/40 bg-warning/5"
      )}
    >
      <div className="flex items-start gap-2.5">
        <IconShieldQuestion
          className={cn(
            "mt-0.5 size-4 shrink-0",
            actionable ? "text-warning" : "text-muted-foreground"
          )}
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {state === "approved"
              ? t("approval.approved")
              : state === "denied"
                ? t("approval.denied")
                : t("approval.request")}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("approval.sensitiveTool")}{" "}
            <span className="font-medium text-foreground/80">{t(`toolMeta.chips.${meta.chipKey}`)}</span>{" "}
            <code className="rounded bg-muted px-1 py-px text-[11px]">
              {data.toolName}
            </code>
            {(state === "expired" || (state === "pending" && !isLive)) &&
              t("approval.expired")}
          </p>
          {inputPreview && (
            <details className="mt-1.5">
              <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                {t("approval.viewDetail")}
              </summary>
              <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted/60 p-2 text-[11px] leading-relaxed">
                {inputPreview}
              </pre>
            </details>
          )}
          {actionable && error && (
            <p role="alert" className="mt-1.5 text-xs text-destructive">
              {error}
            </p>
          )}
          {actionable && (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                disabled={state === "sending"}
                onClick={() => respond(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <IconCheck className="size-3.5" />
                {t("approval.approve")}
              </button>
              <button
                type="button"
                disabled={state === "sending"}
                onClick={() => respond(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-50"
              >
                <IconX className="size-3.5" />
                {t("approval.deny")}
              </button>
              <span className="text-[11px] text-muted-foreground">
                {t("approval.timeout")}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
