import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * « Device cookie » (OWASP) : posé après une connexion complète réussie, il
 * prouve que ce navigateur a déjà ouvert ce compte. Ses essais ont leur propre
 * compteur, donc un inconnu qui martèle l'email ne bloque pas son titulaire. Il
 * ne donne aucun accès : le mot de passe et la 2FA restent exigés.
 */
export const DEVICE_COOKIE = "louis.device";
export const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

function sign(email: string, id: string): string {
  // Même secret qu'Auth.js. Sans lui, n'importe qui pourrait forger le cookie.
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET manquant.");
  return createHmac("sha256", secret)
    .update(`louis:device-cookie:v1:${id}:${email.toLowerCase()}`)
    .digest("base64url");
}

export function createDeviceCookie(email: string): string {
  const id = randomBytes(16).toString("base64url");
  return `${id}.${sign(email, id)}`;
}

/** Identifiant de l'appareil si le cookie est authentique et pour cet email. */
export function readDeviceCookie(
  value: string | undefined,
  email: string
): string | null {
  const [id, signature] = value?.split(".") ?? [];
  if (!id || !signature) return null;
  const expected = Buffer.from(sign(email, id));
  const received = Buffer.from(signature);
  return expected.length === received.length &&
    timingSafeEqual(expected, received)
    ? id
    : null;
}
