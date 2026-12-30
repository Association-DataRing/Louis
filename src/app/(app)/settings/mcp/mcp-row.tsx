"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import {
  IconBolt,
  IconCheck,
  IconAlertTriangle,
  IconCircleDashed,
  IconDots,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import type { McpServerView } from "@/db/schema/mcp-servers";
import {
  deleteMcpServer,
  syncMcpServer,
  toggleMcpServerActive,
} from "./actions";

export function McpRow({ entry }: { entry: McpServerView }) {
  const t = useTranslations("settings.mcp");
  const [pending, startTransition] = useTransition();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const toolCount = entry.toolsJson?.length ?? 0;

  return (
    <div className="px-5 py-4 flex items-center gap-4">
      <div className="shrink-0 size-10 rounded-md bg-muted flex items-center justify-center text-foreground">
        <IconBolt className="size-5" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium truncate">{entry.label}</span>
          <Badge variant="outline" className="shrink-0 text-[10px] uppercase">
            {entry.transport}
          </Badge>
          {toolCount > 0 ? (
            <Badge variant="default" className="shrink-0 text-[10px]">
              {t("row.toolCount", { count: toolCount })}
            </Badge>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
              <IconCircleDashed className="size-3" />
              {t("row.notSynced")}
            </span>
          )}
          {entry.lastSyncError && (
            <span className="inline-flex items-center gap-1 text-[10px] text-destructive">
              <IconAlertTriangle className="size-3" />
              {t("row.syncError")}
            </span>
          )}
          {!entry.lastSyncError && entry.lastSyncedAt && toolCount > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] text-success">
              <IconCheck className="size-3" />
              {t("row.synced")}
            </span>
          )}
        </div>
        <div className="text-xs text-muted-foreground mt-0.5 truncate font-mono">
          {entry.url}
        </div>
        {toolCount > 0 && entry.toolsJson && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {entry.toolsJson.map((t) => (
              <span
                key={t.name}
                title={t.description ?? undefined}
                className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground"
              >
                {t.name}
              </span>
            ))}
          </div>
        )}
        {entry.lastSyncError && (
          <div className="text-xs text-destructive mt-1 truncate">
            {entry.lastSyncError}
          </div>
        )}
      </div>

      <Switch
        checked={entry.isActive}
        disabled={pending}
        onCheckedChange={() => {
          startTransition(async () => {
            const result = await toggleMcpServerActive(entry.id);
            if (!result.ok) toast.error(result.error);
          });
        }}
        aria-label={t("row.toggleAria")}
      />

      <DropdownMenu>
        <DropdownMenuTrigger
          className="size-8 inline-flex items-center justify-center rounded-md hover:bg-accent transition-colors"
          aria-label={t("row.actionsAria")}
        >
          <IconDots className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={pending}
            onSelect={() => {
              startTransition(() => syncMcpServer(entry.id));
            }}
          >
            <IconRefresh className="size-4" />
            {t("row.syncTools")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={pending}
            onSelect={() => setDeleteOpen(true)}
          >
            <IconTrash className="size-4" />
            {t("row.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("row.deleteConfirmTitle")}
        description={t("row.deleteConfirmDescription", { label: entry.label })}
        pending={pending}
        onConfirm={() => {
          startTransition(async () => {
            await deleteMcpServer(entry.id);
            setDeleteOpen(false);
          });
        }}
      />
    </div>
  );
}
