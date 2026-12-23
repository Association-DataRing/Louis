"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  IconArrowsMaximize,
  IconCheck,
  IconLoader2,
  IconX,
} from "@tabler/icons-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { roleMeta } from "../board/agent-role-meta";
import type { AgentEventData } from "./agent-event-badge";

export interface AgentOutputData {
  pipelineRunId?: string;
  agentId?: string;
  role?: string;
  label?: string;
  output?: string;
  round?: number;
}

/**
 * Extrait du UIMessage les sorties d'agents (data-agent-output) plus la
 * sortie streamée du synthétiseur (text). Construit la timeline de
 * délibération à afficher dans la theatre view.
 */
export interface AgentTurn {
  key: string;
  agentId: string;
  role: string;
  label: string;
  round?: number;
  output: string;
  /** true pour la sortie en cours de stream (le synthétiseur final). */
  streaming: boolean;
}

export function buildAgentTurns(
  parts: { type: string; data?: unknown; text?: string }[],
  agentEvents: AgentEventData[],
  finalText: string | null,
  isStreaming: boolean
): AgentTurn[] {
  const turns: AgentTurn[] = [];

  // 1) Sorties complètes des agents intermédiaires (data-agent-output)
  for (const part of parts) {
    if (part.type !== "data-agent-output") continue;
    const d = part.data as AgentOutputData | undefined;
    if (!d?.agentId || !d.output) continue;
    turns.push({
      key: `${d.agentId}-r${d.round ?? 0}`,
      agentId: d.agentId,
      role: d.role ?? "default-chat",
      label: d.label ?? "Agent",
      round: d.round,
      output: d.output,
      streaming: false,
    });
  }

  // 2) Sortie en cours / terminée du synthétiseur final.
  // L'event agent_start du dernier agent qui n'a pas encore de finish =
  // celui qui stream. On récupère son identité dans agentEvents et son
  // contenu dans finalText.
  if (finalText) {
    const eventsByAgent = new Map<
      string,
      { hasStart: boolean; hasFinish: boolean; data: AgentEventData }
    >();
    for (const e of agentEvents) {
      if (!e.agentId) continue;
      const existing = eventsByAgent.get(e.agentId) ?? {
        hasStart: false,
        hasFinish: false,
        data: e,
      };
      if (e.type === "agent_start") existing.hasStart = true;
      if (e.type === "agent_finish") existing.hasFinish = true;
      existing.data = e;
      eventsByAgent.set(e.agentId, existing);
    }

    // Le dernier agent qui a démarré (ordre des events) — c'est le
    // synthétiseur en train de streamer.
    const lastStartedEvent = [...agentEvents]
      .reverse()
      .find((e) => e.type === "agent_start");
    if (lastStartedEvent?.agentId) {
      const turnExists = turns.some(
        (t) => t.agentId === lastStartedEvent.agentId && !t.streaming
      );
      if (!turnExists) {
        const info = eventsByAgent.get(lastStartedEvent.agentId);
        turns.push({
          key: `${lastStartedEvent.agentId}-final`,
          agentId: lastStartedEvent.agentId,
          role: lastStartedEvent.role ?? "default-chat",
          label: lastStartedEvent.label ?? "Maestro",
          output: finalText,
          streaming: isStreaming && !info?.hasFinish,
        });
      }
    }
  }

  return turns;
}

interface AgentTheatreProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineName: string;
  turns: AgentTurn[];
}

/**
 * Theatre view : la salle de délibération. Un onglet par tour (+ synthèse),
 * et dans chaque tour les agents côte à côte en colonnes indépendamment
 * scrollables : on compare les positions au lieu de les lire à la suite.
 * L'onglet actif suit le dernier tour pendant le stream, sauf si
 * l'utilisateur en a épinglé un.
 */
export function AgentTheatre({
  open,
  onOpenChange,
  pipelineName,
  turns,
}: AgentTheatreProps) {
  const t = useTranslations("chat");
  const groups = groupByRound(turns, t);
  const [pinned, setPinned] = useState<string | null>(null);
  const latestKey = groups.at(-1)?.key ?? null;
  const activeKey =
    pinned && groups.some((g) => g.key === pinned) ? pinned : latestKey;
  const active = groups.find((g) => g.key === activeKey) ?? null;
  const participants = [...new Set(turns.map((x) => x.label))];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Fermeture = on repart en mode « suivi du dernier tour ».
        if (!next) setPinned(null);
        onOpenChange(next);
      }}
    >
      <DialogContent
        // `sm:max-w-*` obligatoire : la base du Dialog pose sm:max-w-[520px]
        // et un simple `max-w-5xl` (autre variante) ne l'écrase pas.
        className="sm:max-w-[min(1440px,95vw)] w-[95vw] h-[90vh] p-0 gap-0 overflow-hidden flex flex-col"
        showCloseButton={false}
      >
        <DialogHeader className="px-6 py-4 border-b border-border flex-row items-center justify-between space-y-0 pr-4 gap-6">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-foreground/70">
              {t("theatre.room")}
            </p>
            <DialogTitle className="font-heading text-xl tracking-tight truncate">
              {pipelineName}
            </DialogTitle>
            {participants.length > 0 && (
              <p className="text-xs text-muted-foreground truncate">
                {participants.join(" · ")}
              </p>
            )}
          </div>
          {groups.length > 1 && (
            <div
              role="tablist"
              aria-label={t("theatre.room")}
              className="flex items-center gap-1 rounded-lg bg-muted/60 p-1 shrink-0"
            >
              {groups.map((g) => {
                const selected = g.key === activeKey;
                const streaming = g.turns.some((x) => x.streaming);
                return (
                  <button
                    key={g.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setPinned(g.key)}
                    className={cn(
                      "inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97]",
                      selected
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {g.label ?? t("theatre.finalSynthesis")}
                    {streaming && (
                      <IconLoader2 className="size-3 animate-spin" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-9 shrink-0"
              aria-label={t("theatre.close")}
            >
              <IconX className="size-4" />
            </Button>
          </DialogClose>
        </DialogHeader>

        <div
          role="log"
          aria-live="polite"
          aria-atomic="false"
          aria-relevant="additions"
          className="flex-1 min-h-0 bg-muted/20"
        >
          {!active ? <EmptyState /> : <RoundView key={active.key} round={active} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EmptyState() {
  const t = useTranslations("chat");
  return (
    <div className="text-center py-16 text-sm text-muted-foreground">
      <p>{t("theatre.emptyDeliberation")}</p>
    </div>
  );
}

function groupByRound(
  turns: AgentTurn[],
  t: ReturnType<typeof useTranslations>
): {
  key: string;
  label: string | null;
  turns: AgentTurn[];
}[] {
  const groups = new Map<string, { label: string | null; turns: AgentTurn[] }>();
  for (const turn of turns) {
    const key = turn.streaming
      ? "final"
      : turn.round !== undefined
        ? `round-${turn.round}`
        : "main";
    if (!groups.has(key)) {
      groups.set(key, {
        label:
          key === "final"
            ? t("theatre.finalSynthesis")
            : turn.round !== undefined
              ? t("theatre.round", { round: turn.round })
              : null,
        turns: [],
      });
    }
    groups.get(key)!.turns.push(turn);
  }
  const list = [...groups.entries()].map(([key, g]) => ({ key, ...g }));
  // Le tour « main » (sans numéro) qui suit des tours numérotés, c'est la
  // synthèse rechargée depuis l'historique : on la nomme comme telle.
  for (const g of list) {
    if (g.key === "main" && list.length > 1) g.label = t("theatre.finalSynthesis");
  }
  return list;
}

/**
 * Un tour = ses agents en colonnes (max 3 par rangée, au-delà ça passe à
 * la ligne). La synthèse (1 seul agent) prend une colonne de lecture
 * centrée. Chaque colonne scrolle indépendamment.
 */
function RoundView({
  round,
}: {
  round: { key: string; label: string | null; turns: AgentTurn[] };
}) {
  const n = round.turns.length;
  const single = n === 1;
  return (
    <div
      className={cn(
        "h-full p-5 grid gap-4 auto-rows-fr",
        single
          ? "grid-cols-1 justify-items-center"
          : n === 2
            ? "grid-cols-2"
            : "grid-cols-3"
      )}
    >
      {round.turns.map((turn, i) => (
        <TurnCard
          key={turn.key}
          turn={turn}
          index={i}
          className={single ? "w-full max-w-3xl" : undefined}
        />
      ))}
    </div>
  );
}

function TurnCard({
  turn,
  index,
  className,
}: {
  turn: AgentTurn;
  index: number;
  className?: string;
}) {
  const t = useTranslations("chat");
  const tBoard = useTranslations("board");
  const meta = roleMeta(turn.role);
  const Icon = meta.icon;
  const isFinal = turn.key.endsWith("-final");
  const reduceMotion = useReducedMotion();

  return (
    <motion.article
      role="article"
      aria-label={`${tBoard(meta.labelKey)} : ${turn.label}${turn.round !== undefined ? ` — ${t("theatre.roundLower", { round: turn.round })}` : ""}`}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.2,
        ease: [0.23, 1, 0.32, 1],
        // stagger léger entre colonnes ; jamais bloquant
        delay: reduceMotion ? 0 : index * 0.05,
      }}
      className={cn(
        "min-h-0 flex flex-col rounded-2xl border bg-card overflow-hidden",
        isFinal ? "border-foreground/30 shadow-sm" : "border-border",
        className
      )}
    >
      <div
        className={cn(
          "flex items-center gap-3 px-4 py-3 border-b shrink-0",
          isFinal ? "bg-foreground/5 border-foreground/15" : "bg-muted/30 border-border"
        )}
      >
        <div className="size-9 rounded-lg grid place-items-center bg-foreground/10">
          <Icon className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] uppercase tracking-wider text-foreground/70">
            {tBoard(meta.labelKey)}
          </div>
          <h3 className="font-heading text-sm tracking-tight font-medium truncate">
            {turn.label}
          </h3>
        </div>
        {turn.streaming ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <IconLoader2 className="size-3 animate-spin" />
            {t("theatre.inProgress")}
          </span>
        ) : (
          <IconCheck className="size-3.5 text-success" />
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 prose prose-sm prose-neutral dark:prose-invert max-w-none prose-pre:my-2 prose-headings:font-heading prose-headings:tracking-tight prose-p:my-1.5 prose-ul:my-2 prose-li:my-0.5">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{turn.output}</ReactMarkdown>
      </div>
    </motion.article>
  );
}

/**
 * Bouton compact qui ouvre la theatre view. À placer sur la live panel
 * pour les pipelines multi-agents.
 */
export function OpenTheatreButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("chat");
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 h-9 text-xs text-foreground/70 hover:text-foreground transition-colors px-3 rounded-md hover:bg-accent"
    >
      <IconArrowsMaximize className="size-3.5" />
      {t("theatre.viewDebate")}
    </button>
  );
}
