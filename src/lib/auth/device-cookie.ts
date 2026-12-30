import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * « Device cookie » (OWASP) : posé après une connexion complète réussie, il
 * prouve que ce navigateur a déjà ouvert ce compte. Ses essais ont leur propre
 * compteur, donc un inconnu qui martèle l'email ne bloque pas son titulaire. Il
 * ne donne aucun accès : le mot de passe et la 2FA restent exigés. Il porte
 * `tokenVersion` : changer de mot de passe ou retirer la 2FA l'annule.
 */
export const DEVICE_COOKIE = "louis.device";
export const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

function sign(email: string, id: string, tokenVersion: string): string {
  // Même secret qu'Auth.js. Sans lui, n'importe qui pourrait forger le cookie.
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET manquant.");
  return createHmac("sha256", secret)
    .update(`louis:device-cookie:v1:${id}:${tokenVersion}:${email.toLowerCase()}`)
    .digest("base64url");
}

export function createDeviceCookie(email: string, tokenVersion: number): string {
  const id = randomBytes(16).toString("base64url");
  return `${id}.${tokenVersion}.${sign(email, id, String(tokenVersion))}`;
}

/** Contenu du cookie s'il est authentique et pour cet email. L'appelant doit
 * encore comparer `tokenVersion` à celui du compte. */
export function readDeviceCookie(
  value: string | undefined,
  email: string
): { id: string; tokenVersion: number } | null {
  const [id, tokenVersion, signature] = value?.split(".") ?? [];
  if (!id || !tokenVersion || !signature) return null;
  const expected = Buffer.from(sign(email, id, tokenVersion));
  const received = Buffer.from(signature);
  return expected.length === received.length &&
    timingSafeEqual(expected, received)
    ? { id, tokenVersion: Number(tokenVersion) }
    : null;
}
