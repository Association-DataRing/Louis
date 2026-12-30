"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  IconAlertTriangle,
  IconRefresh,
  IconExternalLink,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { parseError } from "./parse-chat-error";

interface ChatErrorBannerProps {
  error: Error;
  onRetry?: () => void;
}

export function ChatErrorBanner({ error, onRetry }: ChatErrorBannerProps) {
  const t = useTranslations("chat");
  const parsed = parseError(error);
  const base = `errors.${parsed.key}`;
  const title = t(`${base}.title`);
  const description =
    parsed.key === "generic" && parsed.rawMessage
      ? parsed.rawMessage
      : t(`${base}.description`);
  const hint = t.has(`${base}.hint`) ? t(`${base}.hint`) : undefined;
  const hintLabel =
    parsed.hintHref && t.has(`${base}.hintLabel`)
      ? t(`${base}.hintLabel`)
      : undefined;

  return (
    <div
      role="alert"
      className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm flex items-start gap-3"
    >
      <IconAlertTriangle className="size-5 text-destructive shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="font-medium text-foreground">{title}</p>
          <p className="mt-1 text-muted-foreground text-xs leading-relaxed">
            {description}
          </p>
          {hint && (
            <p className="mt-2 text-xs text-muted-foreground italic">
              {hint}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 items-center pt-1">
          {onRetry && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onRetry}
              className="h-8"
            >
              <IconRefresh className="size-3.5" />
              {t("errors.retry")}
            </Button>
          )}
          {parsed.hintHref && hintLabel && (
            <Link
              href={parsed.hintHref}
              className="inline-flex items-center gap-1 text-xs text-foreground/70 hover:text-foreground transition-colors h-8 px-2"
            >
              <IconExternalLink className="size-3.5" />
              {hintLabel}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
