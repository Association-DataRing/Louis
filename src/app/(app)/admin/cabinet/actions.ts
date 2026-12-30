"use server";

import type { ActionResult as BaseActionResult } from "@/lib/actions/result";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { cabinetSettings } from "@/db/schema";
import { requireAdmin } from "@/lib/auth/permissions";
import { recordAudit } from "@/lib/audit";

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  footerText: z.string().trim().max(200),
  legalDisclaimer: z.string().trim().max(1000),
  codeExecutionEnabled: z.boolean(),
  // Champ vide = null : aucune purge.
  retentionDays: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number().int().min(1).max(36500).nullable()),
});

export type ActionResult = BaseActionResult;

export async function updateCabinetSettings(
  _prev: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const { userId } = await requireAdmin();
  const parsed = schema.safeParse({
    name: formData.get("name"),
    footerText: formData.get("footerText"),
    legalDisclaimer: formData.get("legalDisclaimer"),
    codeExecutionEnabled: formData.get("codeExecutionEnabled") === "on",
    retentionDays: formData.get("retentionDays"),
  });
  if (!parsed.success) {
    return { ok: false, error: "Champs invalides." };
  }
  // La ligne unique n'existe pas avant le premier enregistrement.
  const values = { ...parsed.data, updatedAt: new Date() };
  await db
    .insert(cabinetSettings)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: cabinetSettings.id, set: values });
  await recordAudit({
    userId,
    action: "cabinet.update",
    meta: {
      codeExecutionEnabled: parsed.data.codeExecutionEnabled,
      retentionDays: parsed.data.retentionDays,
    },
  });
  revalidatePath("/admin/cabinet");
  return { ok: true };
}
