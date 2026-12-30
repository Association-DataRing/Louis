"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { auth } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import {
  generateTotpSecret,
  matchTotp,
  openTotpSecret,
  otpauthUri,
  sealTotpSecret,
  generateBackupCodes,
} from "@/lib/totp";

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user;
}

/**
 * Démarre l'enrôlement : génère un secret « pending » à confirmer. Refusé si la
 * 2FA est active : sinon une session volée suffirait à remplacer le second
 * facteur. Il faut d'abord la désactiver, ce qui exige un code.
 */
export async function startTotpEnrollment(): Promise<{
  secret: string;
  uri: string;
}> {
  const user = await requireUser();
  const secret = generateTotpSecret();
  const [started] = await db
    .update(users)
    .set({ totpSecretPending: sealTotpSecret(secret) })
    .where(and(eq(users.id, user.id), eq(users.totpEnabled, false)))
    .returning({ id: users.id });
  if (!started) throw new Error("La 2FA est déjà active.");
  return { secret, uri: otpauthUri(secret, user.email) };
}

export type ConfirmResult =
  | { ok: true; backupCodes: string[] }
  | { ok: false; error: string };

/**
 * Confirme l'enrôlement avec un premier code : promeut le secret pending,
 * active la 2FA et renvoie les codes de secours (affichés UNE seule fois).
 */
export async function confirmTotpEnrollment(
  code: string
): Promise<ConfirmResult> {
  const user = await requireUser();
  const rl = await rateLimit("totp", user.id);
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Trop de tentatives. Réessayez dans quelques minutes.",
    };
  }
  const [row] = await db
    .select({ pending: users.totpSecretPending })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  const secret = openTotpSecret(row?.pending ?? null);
  if (!secret) {
    return { ok: false, error: "Aucun enrôlement en cours. Recommencez." };
  }
  const step = matchTotp(secret, code);
  if (step === null) {
    return {
      ok: false,
      error: "Code invalide. Vérifiez l'heure de votre téléphone et réessayez.",
    };
  }
  const backupCodes = generateBackupCodes(8);
  const hashed = await Promise.all(backupCodes.map((c) => bcrypt.hash(c, 10)));
  const [confirmed] = await db
    .update(users)
    .set({
      totpSecret: sealTotpSecret(secret),
      totpSecretPending: null,
      totpEnabled: true,
      // Ce code ne doit plus servir, ni à se connecter ni à désactiver.
      totpLastStep: step,
      backupCodes: hashed,
    })
    .where(and(eq(users.id, user.id), eq(users.totpEnabled, false)))
    .returning({ id: users.id });
  if (!confirmed) {
    return {
      ok: false,
      error: "La 2FA est déjà active. Désactivez-la d'abord avec un code.",
    };
  }
  await recordAudit({
    userId: user.id,
    action: "auth.totp.enabled",
    target: user.email,
  });
  revalidatePath("/settings/security");
  return { ok: true, backupCodes };
}

export type DisableResult = { ok: true } | { ok: false; error: string };

/**
 * Désactive la 2FA — exige un code TOTP courant valide (step-up). Sans cette
 * ré-authentification, une session volée suffirait à retirer le second facteur
 * du compte. Throttlé par compte pour éviter le brute-force du code.
 */
export async function disableTotp(code: string): Promise<DisableResult> {
  const user = await requireUser();
  const rl = await rateLimit("totp", user.id);
  if (!rl.allowed) {
    return {
      ok: false,
      error: "Trop de tentatives. Réessayez dans quelques minutes.",
    };
  }
  const [row] = await db
    .select({ secret: users.totpSecret })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  if (!row?.secret) {
    return { ok: false, error: "La 2FA n'est pas active." };
  }
  const secret = openTotpSecret(row.secret);
  const step = secret ? matchTotp(secret, code) : null;
  // Même règle qu'à la connexion : un code déjà utilisé est refusé.
  const [disabled] =
    step === null
      ? []
      : await db
          .update(users)
          .set({
            totpEnabled: false,
            totpSecret: null,
            totpSecretPending: null,
            backupCodes: null,
            // Désactiver la 2FA invalide aussi les sessions existantes (cf. jwt).
            tokenVersion: sql`${users.tokenVersion} + 1`,
          })
          .where(
            and(
              eq(users.id, user.id),
              eq(users.totpSecret, row.secret),
              or(isNull(users.totpLastStep), lt(users.totpLastStep, step))
            )
          )
          .returning({ id: users.id });
  if (!disabled) {
    await recordAudit({
      userId: user.id,
      action: "auth.totp.failed",
      target: user.email,
      meta: { context: "disable" },
    });
    return {
      ok: false,
      error:
        "Code invalide ou déjà utilisé. Saisissez le prochain code de votre application.",
    };
  }
  await recordAudit({
    userId: user.id,
    action: "auth.totp.disabled",
    target: user.email,
  });
  revalidatePath("/settings/security");
  return { ok: true };
}
