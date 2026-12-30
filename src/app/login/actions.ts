"use server";

import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { knownDevice, signIn, verifyPasswordStep } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";

export type LoginStep = "credentials" | "totp";

export type LoginState = {
  /** Étape que l'UI doit afficher après cette action. */
  step: LoginStep;
  error?: string;
};

/**
 * Extrait l'IP cliente depuis les headers de proxy. Priorité :
 *  - `x-forwarded-for` (premier segment)
 *  - `x-real-ip`
 *  - sinon null : accès direct, sans proxy. Un compteur commun à tous
 *    bloquerait le cabinet au bout de dix connexions ; le plafond par compte
 *    (dans @/auth) reste, lui, toujours appliqué.
 */
async function getClientIp(): Promise<string | null> {
  const h = await headers();
  const xff = h.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  const xri = h.get("x-real-ip");
  if (xri) return xri.trim();
  return null;
}

async function tooManyAttempts(resetAt: number): Promise<string> {
  const t = await getTranslations("errors.actions");
  const retryS = Math.ceil((resetAt - Date.now()) / 1000);
  return t("tooManyAttempts", { seconds: retryS });
}

/**
 * Login en deux temps, piloté par le champ caché `step` :
 *
 *  1. `credentials` — on valide email + mot de passe (sans session). Si le
 *     compte a la 2FA, on renvoie `{ step: "totp" }` pour révéler l'écran de
 *     code. Sinon on finalise directement (signIn → redirect).
 *  2. `totp` — email + mot de passe sont rejoués avec le code ; `signIn`
 *     revalide tout (mot de passe + second facteur) et établit la session.
 *
 * Pour un compte sans 2FA, l'utilisateur ne voit qu'une seule étape : le
 * premier submit le connecte. Le double bcrypt (vérif d'étape 1 puis re-vérif
 * dans `authorize`) est négligeable sur ce chemin froid.
 */
export async function loginAction(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  const t = await getTranslations("errors.actions");
  const step = formData.get("step") === "totp" ? "totp" : "credentials";
  const email = formData.get("email");
  const password = formData.get("password");

  if (typeof email !== "string" || typeof password !== "string") {
    return { step: "credentials", error: t("loginFieldsMissing") };
  }

  // Rate-limit anti brute-force par IP. La fenêtre est globale (toute
  // tentative compte, même valides) — un attaquant qui spamme avec un
  // bon mot de passe pour 1 user verrouille AUSSI les vraies tentatives,
  // mais c'est OK : le verrouillage temporaire est exactement ce qu'on veut.
  // Un appareil déjà connecté à ce compte n'a que son propre compteur (dans
  // @/auth) : l'IP est falsifiable, un tiers pourrait sinon bloquer le cabinet.
  const ip = await getClientIp();
  if (ip && !(await knownDevice(email))) {
    const rl = await rateLimit("login", ip);
    if (!rl.allowed) {
      return { step, error: await tooManyAttempts(rl.resetAt) };
    }
  }

  // --- Étape 1 : vérifier les identifiants, déterminer si la 2FA est requise.
  if (step === "credentials") {
    const res = await verifyPasswordStep(email, password);
    if (res.status === "limited") {
      return { step: "credentials", error: await tooManyAttempts(res.resetAt) };
    }
    if (res.status === "invalid") {
      return { step: "credentials", error: t("loginInvalid") };
    }
    if (res.needsTotp) {
      // Mot de passe valide mais 2FA activée → on demande le code. Aucune
      // session n'est établie tant que le second facteur n'est pas fourni.
      return { step: "totp" };
    }
    // Pas de 2FA : on enchaîne sur la finalisation ci-dessous.
  }

  // --- Finalisation : étape 1 sans 2FA, OU étape 2 avec le code.
  const totp = formData.get("totp");
  try {
    await signIn("credentials", {
      email,
      password,
      totp: typeof totp === "string" ? totp : "",
      redirectTo: "/dashboard",
    });
    // Inatteignable : signIn lève un redirect en cas de succès.
    return { step };
  } catch (err) {
    if (err instanceof AuthError) {
      // À l'étape 2, le mot de passe a déjà été validé : un échec ici = code
      // 2FA invalide. On reste sur l'écran de code.
      if (step === "totp") {
        return { step: "totp", error: t("totpInvalid") };
      }
      return { step: "credentials", error: t("loginInvalid") };
    }
    // Next.js redirect throws are expected — re-throw.
    throw err;
  }
}
