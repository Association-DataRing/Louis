import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { db } from "@/db";
import { ocrSettings, providerKeys } from "@/db/schema";
import { planOcr } from "@/lib/ocr";
import { PROVIDER_CATALOG, sovereigntyOf } from "@/lib/providers/catalog";
import { OcrForm } from "./ocr-form";

// Suggestions de modèles VISION-capable par provider (pour le picker du mode
// vision). Liste indicative — l'utilisateur peut saisir n'importe quel id.
const VISION_SUGGESTIONS: Record<string, string[]> = {
  mistral: ["pixtral-large-latest", "pixtral-12b-latest"],
  openrouter: [
    "mistralai/pixtral-large-2411",
    "openai/gpt-4o",
    "anthropic/claude-3.5-sonnet",
    "qwen/qwen-2.5-vl-72b-instruct",
    "google/gemini-2.5-pro",
  ],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4.1"],
  anthropic: ["claude-sonnet-4-7", "claude-opus-4-7"],
  scaleway: ["pixtral-12b-2409"],
  openai_compatible: [],
  ovh: [],
  albert: [],
};

export default async function OcrSettingsPage() {
  const t = await getTranslations("settings.ocr");
  const session = await auth();
  if (!session?.user) redirect("/login");
  const userId = session.user.id;

  const [[setting], keys, plan] = await Promise.all([
    db.select().from(ocrSettings).where(eq(ocrSettings.userId, userId)).limit(1),
    db
      .select({
        id: providerKeys.id,
        type: providerKeys.type,
        label: providerKeys.label,
        baseUrl: providerKeys.baseUrl,
      })
      .from(providerKeys)
      .where(
        and(eq(providerKeys.userId, userId), eq(providerKeys.isActive, true))
      )
      .orderBy(desc(providerKeys.isDefault), desc(providerKeys.createdAt)),
    planOcr(userId),
  ]);

  const hasMistral = keys.some((k) => k.type === "mistral");
  // Provider distant qui recevra les pages scannées, s'il y en a un.
  const planKey = keys.find((k) => k.id === plan.providerKeyId);
  const remoteProvider =
    plan.providerType &&
    sovereigntyOf(plan.providerType, planKey?.baseUrl) !== "local"
      ? PROVIDER_CATALOG[plan.providerType].label
      : null;

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 md:px-8 md:py-10">
      <header className="mb-8">
        <h1 className="font-heading text-3xl tracking-tight">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("subtitle")}
        </p>
      </header>

      {/* Moteur effectif actuel */}
      <div
        className={`mb-8 rounded-lg border px-4 py-3 text-sm ${
          plan.degraded
            ? "border-amber-500/40 bg-amber-500/10"
            : "border-border bg-card"
        }`}
      >
        <p className="font-medium">
          {t("currentEngine", { engine: t(`engine.${plan.engine}`) })}
          {plan.modelId ? ` — ${plan.modelId}` : ""}
        </p>
        {remoteProvider && (
          <p className="mt-1 text-muted-foreground">
            {t("remote", { provider: remoteProvider })}
          </p>
        )}
        {plan.degraded && (
          <p className="mt-1 text-muted-foreground">
            {t.rich("degraded", {
              providers: (chunks) => (
                <a className="underline" href="/settings/providers">
                  {chunks}
                </a>
              ),
            })}
          </p>
        )}
      </div>

      <div className="rounded-lg border border-border bg-card p-5">
        <OcrForm
          initialMode={setting?.mode ?? "auto"}
          initialProviderKeyId={setting?.providerKeyId ?? null}
          initialModelId={setting?.modelId ?? null}
          keys={keys}
          hasMistral={hasMistral}
          visionSuggestions={VISION_SUGGESTIONS}
        />
      </div>
    </main>
  );
}
