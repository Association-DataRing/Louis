"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import {
  IconCheck,
  IconCircleDashed,
  IconDots,
  IconExternalLink,
  IconKey,
  IconPlayerPlay,
  IconTrash,
} from "@tabler/icons-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import {
  CutoutCard,
  CutoutCardAction,
  CutoutCardContent,
  CutoutCardInsetLabel,
  CutoutCardMedia,
  CutoutCardOverlay,
  CutoutCardPin,
  CutoutCorner,
  cutoutCardSurfaceClassName,
} from "@/components/ui/cutout-card";
import { submitForm } from "@/lib/submit-form";
import {
  CATEGORY_LABEL,
  CONNECTOR_CATALOG,
  type ConnectorType,
} from "@/lib/connectors/catalog";
import type { ConnectorKeyView } from "@/db/schema/connector-keys";
import { cn } from "@/lib/utils";
import {
  createConnectorKey,
  deleteConnectorKey,
  testConnectorKey,
  toggleConnectorKeyActive,
  updateConnectorKey,
} from "./actions";

type Props = {
  type: ConnectorType;
  keys: ConnectorKeyView[];
};

export function ConnectorCard({ type, keys }: Props) {
  const t = useTranslations("settings.connectors");
  const meta = CONNECTOR_CATALOG[type];
  const Icon = meta.icon;
  const primary = keys[0] ?? null;
  const isConfigured = !!primary;
  const [pending, startTransition] = useTransition();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  function openDialog() {
    setDialogMode(isConfigured ? "edit" : "create");
    setError(null);
    setDialogOpen(true);
  }

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result =
        dialogMode === "create"
          ? await createConnectorKey(null, formData)
          : await updateConnectorKey(null, formData);
      if (result.ok) {
        setDialogOpen(false);
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <>
      <CutoutCard
        className={cn(cutoutCardSurfaceClassName, "flex flex-col")}
      >
        <CutoutCardMedia
          className="relative h-44 w-full"
          style={{ background: meta.accent }}
        >
          <div
            aria-hidden
            className="absolute inset-0 m-auto h-20 w-20 transition-transform duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover/cutout:scale-110"
            style={{
              WebkitMaskImage: `url(${meta.logo})`,
              maskImage: `url(${meta.logo})`,
              WebkitMaskRepeat: "no-repeat",
              maskRepeat: "no-repeat",
              WebkitMaskPosition: "center",
              maskPosition: "center",
              WebkitMaskSize: "contain",
              maskSize: "contain",
              backgroundColor: meta.logoTint,
            }}
          />
          <CutoutCardOverlay />

          {/* Category pin — top-left */}
          <CutoutCardPin className="left-3 top-3 flex items-center gap-1 rounded-full bg-card/85 px-2 py-1 backdrop-blur-sm">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-card-foreground">
              {CATEGORY_LABEL[meta.category]}
            </span>
          </CutoutCardPin>

          {/* Switch pin — top-right floating pill */}
          {isConfigured && (
            <CutoutCardPin
              className="right-3 top-3 flex items-center gap-2 rounded-full bg-card/85 px-2.5 py-1 backdrop-blur-sm"
            >
              <span className="text-[10px] font-medium text-card-foreground/80">
                {primary.isActive ? t("status.active") : t("status.inactive")}
              </span>
              <Switch
                checked={primary.isActive}
                disabled={pending}
                onCheckedChange={() => {
                  startTransition(async () => {
                    const result = await toggleConnectorKeyActive(primary.id);
                    if (!result.ok) toast.error(result.error);
                  });
                }}
                aria-label={t("card.toggleAria")}
              />
            </CutoutCardPin>
          )}

          {/* Status inset label — bottom-left */}
          <CutoutCardInsetLabel className="bottom-0 left-0 flex items-center gap-2 rounded-tr-[20px] bg-card px-4 py-2.5">
            {isConfigured ? (
              <>
                <IconCheck className="size-3.5 text-success" />
                <span className="text-[11px] font-semibold uppercase tracking-widest text-card-foreground">
                  {t("status.configured")}
                </span>
                {keys.length > 1 && (
                  <Badge variant="outline" className="text-[10px]">
                    +{keys.length - 1}
                  </Badge>
                )}
              </>
            ) : (
              <>
                <IconCircleDashed className="size-3.5 text-muted-foreground" />
                <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                  {t("status.notConfigured")}
                </span>
              </>
            )}
            <CutoutCorner className="absolute -right-[31px] -bottom-px rotate-90 text-card" />
            <CutoutCorner className="absolute -top-[31px] -left-px rotate-90 text-card" />
          </CutoutCardInsetLabel>
        </CutoutCardMedia>

        <CutoutCardContent className="flex flex-1 flex-col gap-3 p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <h3 className="font-heading text-base tracking-tight truncate">
                {meta.label}
              </h3>
              <a
                href={meta.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground hover:text-foreground transition-colors"
                aria-label={t("card.docsAria")}
              >
                <IconExternalLink className="size-3.5" />
              </a>
            </div>
            {isConfigured && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="-mt-1 -mr-1 size-7 inline-flex shrink-0 items-center justify-center rounded-md border border-border hover:bg-accent transition-colors disabled:opacity-50"
                  aria-label={t("card.actionsAria")}
                  disabled={pending}
                >
                  <IconDots className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={pending}
                    onSelect={() =>
                      startTransition(async () => {
                        const status = await testConnectorKey(primary.id);
                        if (status === "ok") toast.success(t("toast.success"));
                        else if (status === "auth_error")
                          toast.error(t("toast.authError"));
                        else if (status === "config_error")
                          toast.error(t("toast.configError"));
                        else if (status)
                          toast.error(t("toast.networkError"));
                      })
                    }
                  >
                    <IconPlayerPlay className="size-4" />
                    {t("menu.test")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={pending}
                    onSelect={() => setDeleteOpen(true)}
                  >
                    <IconTrash className="size-4" />
                    {t("menu.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            {meta.description}
          </p>

          {isConfigured && primary.lastTestStatus && (
            <ConnectorTestBadge status={primary.lastTestStatus} />
          )}

          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[10px] text-muted-foreground mr-1">
              {t("card.unlocks")}
            </span>
            {meta.unlocks.map((u) => (
              <Badge key={u} variant="outline" className="text-[10px]">
                {u}
              </Badge>
            ))}
            {meta.comingSoon && meta.comingSoon.length > 0 && (
              <>
                <span className="text-[10px] text-muted-foreground ml-1">
                  {t("card.comingSoon")}
                </span>
                {meta.comingSoon.map((u) => (
                  <Badge
                    key={u}
                    variant="outline"
                    className="text-[10px] border-dashed text-muted-foreground"
                  >
                    {u}
                  </Badge>
                ))}
              </>
            )}
          </div>

          {isConfigured && (
            <p className="text-[11px] text-muted-foreground truncate">
              <span className="font-mono">••••</span>{" "}
              <span className="font-medium text-foreground/80">
                {primary.label}
              </span>
            </p>
          )}

          <div className="mt-auto pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={openDialog}
              aria-label={t(
                isConfigured ? "card.editLabel" : "card.configureLabel",
                { label: meta.label }
              )}
            >
              <IconKey className="size-3.5" />
              {isConfigured ? t("card.edit") : t("card.configure")}
            </Button>
          </div>
        </CutoutCardContent>

        <CutoutCardAction className="right-5 bottom-5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-[11px] font-semibold uppercase tracking-widest text-primary-foreground shadow-sm">
            <IconKey className="size-3" />
            {isConfigured ? t("card.edit") : t("card.configure")}
          </span>
        </CutoutCardAction>
      </CutoutCard>

      {isConfigured && (
        <ConfirmDeleteDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          title={t("delete.title")}
          description={t("delete.description", { label: primary.label })}
          pending={pending}
          onConfirm={() => {
            startTransition(async () => {
              await deleteConnectorKey(primary.id);
              setDeleteOpen(false);
            });
          }}
        />
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-heading flex items-center gap-2">
              <Icon className="size-5" />
              {dialogMode === "create"
                ? t("dialog.titleCreate", { label: meta.label })
                : t("dialog.titleEdit", { label: meta.label })}
            </DialogTitle>
            <DialogDescription>
              {dialogMode === "create"
                ? t("dialog.descCreate")
                : t("dialog.descEdit")}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submitForm(handleSubmit)} className="space-y-4">
            {dialogMode === "create" ? (
              <input type="hidden" name="type" value={meta.type} />
            ) : (
              <input type="hidden" name="id" value={primary?.id ?? ""} />
            )}

            <div className="space-y-2">
              <Label htmlFor={`label-${meta.type}`}>{t("dialog.labelField")}</Label>
              <Input
                id={`label-${meta.type}`}
                name="label"
                required={dialogMode === "create"}
                maxLength={80}
                defaultValue={dialogMode === "edit" ? primary?.label ?? "" : ""}
                placeholder={t("dialog.labelPlaceholder", { label: meta.label })}
              />
            </div>

            {meta.credentialFields.map((field) => (
              <div key={field.name} className="space-y-2">
                <Label htmlFor={`${field.name}-${meta.type}`}>
                  {field.label}
                  {dialogMode === "edit" && (
                    <span className="ml-1 text-[10px] text-muted-foreground font-normal">
                      {t("dialog.keepEmpty")}
                    </span>
                  )}
                </Label>
                <Input
                  id={`${field.name}-${meta.type}`}
                  name={field.name}
                  type={field.type}
                  required={dialogMode === "create" && field.required}
                  placeholder={field.placeholder}
                  autoComplete="off"
                />
                {field.help && (
                  <p className="text-xs text-muted-foreground">{field.help}</p>
                )}
              </div>
            ))}

            <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
              <span>{t("card.unlocks")}</span>
              {meta.unlocks.map((u) => (
                <Badge key={u} variant="outline" className="text-[10px]">
                  {u}
                </Badge>
              ))}
              {meta.comingSoon && meta.comingSoon.length > 0 && (
                <>
                  <span className="text-muted-foreground">{t("card.comingSoon")}</span>
                  {meta.comingSoon.map((u) => (
                    <Badge
                      key={u}
                      variant="outline"
                      className="text-[10px] border-dashed text-muted-foreground"
                    >
                      {u}
                    </Badge>
                  ))}
                </>
              )}
            </div>

            <a
              href={meta.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline underline-offset-2"
            >
              {t("dialog.getCredentials")}
              <IconExternalLink className="size-3" />
            </a>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDialogOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending
                  ? t("dialog.saving")
                  : dialogMode === "create"
                    ? t("card.configure")
                    : t("card.edit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Dernier résultat du test de connexion d'un connecteur (R5). */
function ConnectorTestBadge({ status }: { status: string }) {
  const t = useTranslations("settings.connectors");
  const map: Record<string, { label: string; cls: string }> = {
    ok: { label: t("test.ok"), cls: "text-success border-success/40" },
    auth_error: {
      label: t("test.authError"),
      cls: "text-destructive border-destructive/40",
    },
    config_error: {
      label: t("test.configError"),
      cls: "text-warning border-warning/40",
    },
    network_error: {
      label: t("test.networkError"),
      cls: "text-destructive border-destructive/40",
    },
  };
  const m = map[status] ?? { label: status, cls: "text-muted-foreground" };
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]",
        m.cls
      )}
    >
      {t("test.lastTest", { label: m.label })}
    </span>
  );
}
