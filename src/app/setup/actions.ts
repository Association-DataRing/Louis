"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import { AuthError } from "next-auth";
import { sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { signIn } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { instanceIsFresh } from "@/lib/setup/status";
import { requireUserId } from "@/lib/auth/permissions";
import { listEnabledModels } from "@/lib/providers/enabled-models";

const adminSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email(),
  password: z.string().min(12).max(200),
});

export type CreateAdminResult = { ok: true } | { ok: false; error: string };

/**
 * Crée le premier compte administrateur de l'instance puis ouvre sa session.
 *
 * Ne fonctionne QUE sur une instance fraîche (zéro utilisateur) : dès qu'un
 * compte existe, l'action est verrouillée — /setup ne peut jamais servir à
 * créer un compte sur une instance déjà installée. La
 * vérification est refaite sous verrou : deux envois simultanés ne créent pas
 * deux administrateurs.
 */
export async function createFirstAdmin(
  _prev: CreateAdminResult | null,
  formData: FormData
): Promise<CreateAdminResult> {
  const t = await getTranslations("setup.errors");
  if (!(await instanceIsFresh())) {
    return { ok: false, error: t("alreadyInstalled") };
  }

  const parsed = adminSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: t("invalidFields"),
    };
  }

  const { name, email, password } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);

  let userId: string;
  try {
    userId = await db.transaction(async (tx) => {
      await tx.execute(sql`lock table ${users} in share row exclusive mode`);
      const [existing] = await tx.select({ id: users.id }).from(users).limit(1);
      if (existing) throw new Error("Instance déjà installée.");
      const [created] = await tx
        .insert(users)
        .values({ email, name, passwordHash, role: "admin" })
        .returning({ id: users.id });
      return created.id;
    });
  } catch {
    return { ok: false, error: t("createFailed") };
  }

  await recordAudit({
    userId,
    action: "user.create",
    target: email,
    meta: { via: "setup", role: "admin" },
  });

  // Redirection réelle vers /setup : le navigateur re-requête la page AVEC
  // le cookie de session fraîchement posé, et le wizard reprend à l'étape
  // provider. Un signIn sans redirect ne suffit pas — le re-render déclenché
  // par l'action s'exécute dans la requête courante, dont les cookies ne
  // contiennent pas encore la session, et le garde de /setup renverrait
  // l'utilisateur sur /login en plein milieu du parcours.
  try {
    await signIn("credentials", { email, password, redirectTo: "/setup" });
  } catch (err) {
    if (err instanceof AuthError) {
      return {
        ok: false,
        error: t("signInFailed"),
      };
    }
    throw err; // NEXT_REDIRECT : navigation prise en charge par Next.
  }

  return { ok: true };
}

/**
 * Active le catalogue de modèles des providers connectés (auto-seed) et
 * renvoie le nombre de modèles prêts — affiché sur l'écran final du wizard.
 */
export async function activateDefaultModels(): Promise<number> {
  const userId = await requireUserId();
  const models = await listEnabledModels(userId);
  return models.length;
}
