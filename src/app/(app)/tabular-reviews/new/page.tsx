import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import { IconArrowLeft } from "@tabler/icons-react";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, providerKeys } from "@/db/schema";
import type { ProviderType } from "@/lib/providers/catalog";
import { listEnabledModels } from "@/lib/providers/enabled-models";
import { NewReviewForm } from "./new-review-form";

export default async function NewReviewPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const userId = session.user.id;
  const t = await getTranslations("tabularReviews");

  const [activeKeys, enabledRows, docList] = await Promise.all([
    db
      .select({
        id: providerKeys.id,
        label: providerKeys.label,
        type: providerKeys.type,
      })
      .from(providerKeys)
      .where(
        and(
          eq(providerKeys.userId, userId),
          eq(providerKeys.isActive, true)
        )
      )
      .orderBy(desc(providerKeys.isDefault), desc(providerKeys.createdAt)),
    listEnabledModels(userId),
    db
      .select({
        id: documents.id,
        filename: documents.filename,
      })
      .from(documents)
      .where(
        and(
          eq(documents.userId, userId),
          or(
            isNotNull(documents.extractedText),
            isNotNull(documents.encExtractedText)
          )
        )
      )
      .orderBy(desc(documents.createdAt)),
  ]);

  if (activeKeys.length === 0) {
    return (
      <main className="mx-auto w-full max-w-3xl px-6 py-8 md:px-8 md:py-10">
        <Link
          href="/tabular-reviews"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-4 transition-colors"
        >
          <IconArrowLeft className="size-3.5" />
          {t("new.back")}
        </Link>
        <h1 className="font-heading text-3xl tracking-tight">
          {t("new.title")}
        </h1>
        <div className="mt-6 border border-dashed border-border rounded-lg p-10 text-center">
          <p className="text-sm text-muted-foreground">
            {t("new.noProviderBody")}
          </p>
          <Link
            href="/providers"
            className="mt-6 inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {t("new.configureProvider")}
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-6 py-8 md:px-8 md:py-10">
      <Link
        href="/tabular-reviews"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-4 transition-colors"
      >
        <IconArrowLeft className="size-3.5" />
        {t("new.back")}
      </Link>
      <header className="mb-8">
        <h1 className="font-heading text-3xl tracking-tight">
          {t("new.fullTitle")}
        </h1>
        <p className="mt-2 text-muted-foreground">
          {t("new.subtitle")}
        </p>
      </header>

      <NewReviewForm
        providerKeys={activeKeys}
        enabledModels={enabledRows.map((r) => ({
          providerType: r.providerType as ProviderType,
          id: r.modelId,
          label: r.label ?? r.modelId,
          hint: r.hint ?? undefined,
        }))}
        documents={docList}
      />
    </main>
  );
}
