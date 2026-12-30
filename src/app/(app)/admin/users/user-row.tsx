"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  IconDots,
  IconKey,
  IconCoin,
  IconUserCheck,
  IconUserOff,
  IconShield,
  IconShieldOff,
  IconShieldX,
  IconTrash,
} from "@tabler/icons-react";
import { Badge } from "@/components/ui/badge";
import { formatRelativeFr } from "@/lib/format/time";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { submitForm } from "@/lib/submit-form";
import {
  deleteUser,
  resetUserPassword,
  resetUserTwoFactor,
  setUserRole,
  toggleUserActive,
  transferUserSharedData,
  updateUserQuota,
  type SharedSummary,
} from "./actions";
import type { UserRole } from "@/db/schema/users";

type Entry = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  lastLogin: Date | null;
  createdAt: Date;
  monthlyQuotaCents: number | null;
  totpEnabled: boolean;
};

export type UserStats = {
  convCount: number;
  docCount: number;
  projectCount: number;
  monthCost: Record<"EUR" | "USD", number>;
  lastActivity: Date | null;
};

export type UserEntryWithStats = Entry & { stats: UserStats };


function formatEurFromCents(cents: number | null): string {
  if (cents == null) return "—";
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}

function StatCell({ label, value }: { label: string; value: number }) {
  return (
    <div className="text-right">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 font-medium text-foreground">{value}</div>
    </div>
  );
}

export function UserRow({
  entry,
  currentUserId,
  heirs,
}: {
  entry: UserEntryWithStats;
  currentUserId: string;
  /** Comptes actifs à qui transférer les données partagées. */
  heirs: { id: string; name: string; email: string }[];
}) {
  const t = useTranslations("admin.users");
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [shared, setShared] = useState<SharedSummary | null>(null);
  const [heirId, setHeirId] = useState("");
  const [totpOpen, setTotpOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const [quotaDraftEuros, setQuotaDraftEuros] = useState(
    entry.monthlyQuotaCents != null
      ? (entry.monthlyQuotaCents / 100).toString()
      : ""
  );
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const isSelf = entry.id === currentUserId;

  // Cumul ce mois en € pour ce user (somme des coûts EUR+USD convertis
  // approximativement — pas de change rate ici, on affiche les EUR si
  // dispo sinon les USD).
  const monthSpentCents = Math.round(
    (entry.stats.monthCost.EUR + entry.stats.monthCost.USD) * 100
  );
  const quotaCents = entry.monthlyQuotaCents;
  const quotaPercent =
    quotaCents != null && quotaCents > 0
      ? Math.min(100, Math.round((monthSpentCents / quotaCents) * 100))
      : null;

  function handleSaveQuota() {
    setQuotaError(null);
    const trimmed = quotaDraftEuros.trim();
    // Reset = champ vide → null
    if (trimmed === "") {
      startTransition(async () => {
        const result = await updateUserQuota(entry.id, null);
        if (!result.ok) {
          setQuotaError(result.error);
          return;
        }
        setQuotaOpen(false);
      });
      return;
    }
    const parsed = Number(trimmed.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setQuotaError(t("quotaInvalid"));
      return;
    }
    const cents = Math.round(parsed * 100);
    startTransition(async () => {
      const result = await updateUserQuota(entry.id, cents);
      if (!result.ok) {
        setQuotaError(result.error);
        return;
      }
      setQuotaOpen(false);
    });
  }

  function showFeedback(message: string) {
    setFeedback(message);
    window.setTimeout(() => setFeedback(null), 4000);
  }

  // Un seul bouton : transférer tant que des données sont partagées, puis
  // supprimer. L'administrateur confirme donc chacun des deux gestes.
  function handleDelete() {
    setDeleteError(null);
    startTransition(async () => {
      if (shared) {
        const result = await transferUserSharedData(entry.id, heirId || null);
        if (result.ok) setShared(null);
        else setDeleteError(result.error);
        return;
      }
      const result = await deleteUser(entry.id);
      if (result.ok) {
        setDeleteOpen(false);
        return;
      }
      setDeleteError(result.error);
      setShared(result.shared ?? null);
    });
  }

  function handleResetTwoFactor() {
    startTransition(async () => {
      const result = await resetUserTwoFactor(entry.id);
      setTotpOpen(false);
      showFeedback(
        result.ok ? t("totpResetFor", { email: entry.email }) : result.error
      );
    });
  }

  function handleResetPassword(formData: FormData) {
    setResetError(null);
    const next = (formData.get("password") as string)?.trim() ?? "";
    if (next.length < 10) {
      setResetError(t("passwordTooShort"));
      return;
    }
    startTransition(async () => {
      const result = await resetUserPassword(entry.id, next);
      if (result.ok) {
        setResetOpen(false);
        showFeedback(t("passwordResetFor", { email: entry.email }));
      } else {
        setResetError(result.error);
      }
    });
  }

  return (
    <div className="px-5 py-4 flex items-center gap-4">
      <div className="shrink-0 size-9 rounded-full bg-muted flex items-center justify-center text-foreground font-medium text-sm">
        {entry.name.slice(0, 1).toUpperCase()}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href={`/admin/users/${entry.id}`}
            className="font-medium truncate hover:underline underline-offset-2"
          >
            {entry.name}
          </Link>
          {entry.role === "admin" && (
            <Badge variant="default" className="text-[10px] gap-1">
              <IconShield className="size-2.5" />
              {t("badgeAdmin")}
            </Badge>
          )}
          {!entry.isActive && (
            <Badge variant="outline" className="text-[10px]">
              {t("badgeDisabled")}
            </Badge>
          )}
          {isSelf && (
            <Badge variant="secondary" className="text-[10px]">
              {t("badgeYou")}
            </Badge>
          )}
        </div>
        <div className="text-xs text-muted-foreground mt-0.5 truncate">
          {entry.email}
          {" · "}
          {entry.stats.lastActivity
            ? t("lastActive", {
                time: formatRelativeFr(entry.stats.lastActivity),
              })
            : entry.lastLogin
              ? t("lastConnected", {
                  time: formatRelativeFr(entry.lastLogin),
                })
              : t("neverUsed")}
        </div>
        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className="text-xs text-success mt-1"
          >
            {feedback}
          </div>
        )}

        {/* Résumé compact des stats sur mobile : la rangée détaillée
            (Conv./Docs/Projets/Ce mois) est masquée < md, on reflow donc
            les chiffres ici pour ne pas les perdre sur petit écran. */}
        <div className="md:hidden mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-muted-foreground">
          <span>
            <span className="opacity-70">{t("statConv")} </span>
            <span className="font-medium text-foreground">
              {entry.stats.convCount}
            </span>
          </span>
          <span>
            <span className="opacity-70">{t("statDocs")} </span>
            <span className="font-medium text-foreground">
              {entry.stats.docCount}
            </span>
          </span>
          <span>
            <span className="opacity-70">{t("statProjects")} </span>
            <span className="font-medium text-foreground">
              {entry.stats.projectCount}
            </span>
          </span>
          <span>
            <span className="opacity-70">{t("statMonth")} </span>
            <span
              className={`font-medium ${
                quotaCents != null &&
                quotaCents > 0 &&
                monthSpentCents >= quotaCents
                  ? "text-destructive"
                  : "text-foreground"
              }`}
            >
              {formatEurFromCents(monthSpentCents)}
              {quotaCents != null && (
                <span className="font-normal opacity-70">
                  {" / "}
                  {formatEurFromCents(quotaCents)}
                </span>
              )}
            </span>
          </span>
        </div>
      </div>

      {/* Stats compactes : 4 chiffres en tabular-nums. Cabinet-friendly :
          on voit d'un coup d'œil le volume et le coût. */}
      <div className="hidden md:flex shrink-0 items-center gap-5 text-xs tabular-nums text-muted-foreground">
        <StatCell label={t("statConv")} value={entry.stats.convCount} />
        <StatCell label={t("statDocs")} value={entry.stats.docCount} />
        <StatCell label={t("statProjects")} value={entry.stats.projectCount} />
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {t("statMonth")}
          </div>
          <div
            className={`mt-0.5 font-medium ${
              quotaCents != null &&
              quotaCents > 0 &&
              monthSpentCents >= quotaCents
                ? "text-destructive"
                : "text-foreground"
            }`}
          >
            {formatEurFromCents(monthSpentCents)}
            {quotaCents != null && (
              <span className="text-muted-foreground font-normal">
                {" / "}
                {formatEurFromCents(quotaCents)}
              </span>
            )}
          </div>
          {quotaPercent != null && (
            <div
              className="mt-1 h-1 w-20 rounded-full bg-muted overflow-hidden"
              role="progressbar"
              aria-label={t("quotaAria")}
              aria-valuenow={monthSpentCents}
              aria-valuemin={0}
              aria-valuemax={quotaCents ?? undefined}
            >
              <div
                className={`h-full transition-all ${
                  quotaPercent >= 100
                    ? "bg-destructive"
                    : quotaPercent >= 80
                      ? "bg-warning"
                      : "bg-foreground/60"
                }`}
                style={{ width: `${quotaPercent}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Aucune action n'est applicable sur son propre compte (anti-lockout
          côté server) — autant retirer complètement le trigger plutôt que
          le laisser disabled, ce qui laisse penser que ça doit faire
          quelque chose. */}
      {!isSelf && (
      <DropdownMenu>
        <DropdownMenuTrigger
          className="size-8 inline-flex items-center justify-center rounded-md hover:bg-accent transition-colors disabled:opacity-50"
          aria-label={t("actionsAria")}
          disabled={pending}
        >
          <IconDots className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setResetError(null);
              setResetOpen(true);
            }}
          >
            <IconKey className="size-4" />
            {t("actionResetPassword")}
          </DropdownMenuItem>
          {entry.totpEnabled && (
            <DropdownMenuItem onSelect={() => setTotpOpen(true)}>
              <IconShieldX className="size-4" />
              {t("actionResetTotp")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              setQuotaError(null);
              setQuotaDraftEuros(
                entry.monthlyQuotaCents != null
                  ? (entry.monthlyQuotaCents / 100).toString()
                  : ""
              );
              setQuotaOpen(true);
            }}
          >
            <IconCoin className="size-4" />
            {t("actionQuota")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              startTransition(async () => {
                const nextRole =
                  entry.role === "admin" ? "member" : "admin";
                const result = await setUserRole(entry.id, nextRole);
                if (!result.ok) showFeedback(result.error);
              });
            }}
          >
            {entry.role === "admin" ? (
              <>
                <IconShieldOff className="size-4" />
                {t("actionDemote")}
              </>
            ) : (
              <>
                <IconShield className="size-4" />
                {t("actionPromote")}
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              startTransition(async () => {
                const result = await toggleUserActive(entry.id);
                if (!result.ok) showFeedback(result.error);
              });
            }}
          >
            {entry.isActive ? (
              <>
                <IconUserOff className="size-4" />
                {t("actionDeactivate")}
              </>
            ) : (
              <>
                <IconUserCheck className="size-4" />
                {t("actionActivate")}
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setDeleteError(null);
              setShared(null);
              setHeirId("");
              setDeleteOpen(true);
            }}
          >
            <IconTrash className="size-4" />
            {t("actionDelete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      )}

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("deleteTitle")}
        description={
          <div className="space-y-3">
            {!shared && (
              <p>{t("deleteDescription", { email: entry.email })}</p>
            )}
            {deleteError && (
              <Alert variant="destructive">
                <AlertDescription>{deleteError}</AlertDescription>
              </Alert>
            )}
            {shared && shared.returned.length > 0 && (
              <ul className="list-disc space-y-1 pl-4">
                {shared.returned.map((r) => (
                  <li key={`${r.owner} ${r.project}`}>
                    {t("transferReturned", r)}
                  </li>
                ))}
              </ul>
            )}
            {shared && shared.projects.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor={`heir-${entry.id}`}>
                  {t("transferLabel", { projects: shared.projects.join(", ") })}
                </Label>
                <select
                  id={`heir-${entry.id}`}
                  value={heirId}
                  onChange={(e) => setHeirId(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <option value="">{t("transferPlaceholder")}</option>
                  {heirs.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email})
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {t("transferHelp")}
                </p>
              </div>
            )}
          </div>
        }
        actionLabel={shared ? t("transferSubmit") : undefined}
        pendingLabel={shared ? t("transferring") : undefined}
        variant={shared ? "default" : "destructive"}
        pending={pending}
        onConfirm={handleDelete}
      />

      <ConfirmDeleteDialog
        open={totpOpen}
        onOpenChange={setTotpOpen}
        title={t("totpResetTitle")}
        description={t("totpResetDescription", { email: entry.email })}
        actionLabel={t("resetSubmit")}
        pendingLabel={t("resetSubmitting")}
        pending={pending}
        onConfirm={handleResetTwoFactor}
      />

      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-heading">
              {t("resetTitle")}
            </DialogTitle>
            <DialogDescription>
              {t.rich("resetDescription", {
                email: entry.email,
                strong: (chunks) => <strong>{chunks}</strong>,
              })}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitForm(handleResetPassword)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`reset-pwd-${entry.id}`}>
                {t("resetPasswordLabel")}
              </Label>
              <Input
                id={`reset-pwd-${entry.id}`}
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                placeholder={t("resetPasswordPlaceholder")}
                autoFocus
              />
            </div>
            {resetError && (
              <Alert variant="destructive">
                <AlertDescription>{resetError}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setResetOpen(false)}
                disabled={pending}
              >
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? t("resetSubmitting") : t("resetSubmit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={quotaOpen} onOpenChange={setQuotaOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-heading">{t("quotaTitle")}</DialogTitle>
            <DialogDescription>
              {t.rich("quotaDescription", {
                email: entry.email,
                strong: (chunks) => <strong>{chunks}</strong>,
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`quota-${entry.id}`}>
                {t("quotaAmountLabel")}
              </Label>
              <div className="relative">
                <Input
                  id={`quota-${entry.id}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={quotaDraftEuros}
                  onChange={(e) => setQuotaDraftEuros(e.target.value)}
                  placeholder={t("quotaNoLimitPlaceholder")}
                  autoFocus
                  className="pr-8"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">
                  €
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {t("quotaConsumed")}{" "}
                <span className="tabular-nums font-medium text-foreground">
                  {formatEurFromCents(monthSpentCents)}
                </span>
              </p>
            </div>
            {quotaError && (
              <Alert variant="destructive">
                <AlertDescription>{quotaError}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter className="flex items-center justify-between sm:justify-between gap-2">
            {entry.monthlyQuotaCents != null && (
              <button
                type="button"
                onClick={() => {
                  setQuotaDraftEuros("");
                }}
                disabled={pending}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              >
                {t("quotaRemoveLimit")}
              </button>
            )}
            <div className="flex items-center gap-2 ml-auto">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setQuotaOpen(false)}
                disabled={pending}
              >
                {t("cancel")}
              </Button>
              <Button
                type="button"
                onClick={handleSaveQuota}
                disabled={pending}
              >
                {pending ? t("saving") : t("save")}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
