"use server";

import type { ActionResult as BaseActionResult } from "@/lib/actions/result";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { db } from "@/db";
import { documents, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth/permissions";
import { recordAudit } from "@/lib/audit";
import { deleteDocumentFiles } from "@/lib/document-files";
import {
  getSharedHoldings,
  keepOthersVersions,
  transferSharedHoldings,
  type SharedHoldings,
} from "@/lib/projects/ownership";

const createSchema = z.object({
  email: z.email(),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(10, "Au moins 10 caractères"),
  role: z.enum(["admin", "member"]),
});

export type ActionResult = BaseActionResult;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function createUser(
  _prev: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();

  const parsed = createSchema.safeParse({
    email: formData.get("email"),
    name: formData.get("name"),
    password: formData.get("password"),
    role: formData.get("role"),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message };
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);

  try {
    await db.insert(users).values({
      email: parsed.data.email,
      name: parsed.data.name,
      passwordHash,
      role: parsed.data.role,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur";
    if (msg.includes("users_email_unique")) {
      return { ok: false, error: "Cet email est déjà utilisé." };
    }
    return { ok: false, error: "Impossible de créer l'utilisateur." };
  }

  await recordAudit({
    userId: adminId,
    action: "user.create",
    target: parsed.data.email,
    meta: { role: parsed.data.role },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

/**
 * Postgres accepte un même UUID sous plusieurs écritures (majuscules, sans
 * tirets). Les gardes « pas soi-même » et « dernier administrateur » comparent
 * des chaînes : sans cette forme unique, elles se contournaient.
 */
const canonicalId = (id: string) => z.uuid().parse(id).toLowerCase();

/**
 * Applique `change` sauf s'il retire le dernier administrateur actif, sans quoi
 * plus personne n'administre l'instance. Les lignes des administrateurs sont
 * verrouillées : deux admins qui se retirent l'un l'autre passent à la suite, et
 * le second est refusé s'il ne reste que lui.
 */
async function unlessLastAdmin(
  id: string,
  change: (tx: Tx) => Promise<unknown>
): Promise<ActionResult> {
  return db.transaction(async (tx) => {
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.isActive, true)))
      .orderBy(users.id)
      .for("update");
    if (admins.length === 1 && admins[0].id === id) {
      return {
        ok: false,
        error: "Au moins un administrateur actif doit rester.",
      };
    }
    await change(tx);
    return { ok: true };
  });
}

export async function toggleUserActive(id: string): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  // Prevent admin from deactivating themselves to avoid locking out their own session.
  if (id === adminId) {
    return { ok: false, error: "Vous ne pouvez pas désactiver votre compte." };
  }

  const [current] = await db
    .select({ isActive: users.isActive, email: users.email })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!current) return { ok: false, error: "Utilisateur introuvable." };

  const result = await unlessLastAdmin(id, (tx) =>
    tx
      .update(users)
      .set({ isActive: !current.isActive })
      .where(eq(users.id, id))
  );
  if (!result.ok) return result;
  await recordAudit({
    userId: adminId,
    action: current.isActive ? "user.disable" : "user.enable",
    target: current.email,
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

/** Ce que le transfert déplacerait, nommé pour l'administrateur. */
export type SharedSummary = {
  /** Projets partagés du compte : à donner à l'utilisateur choisi. */
  projects: string[];
  /** Pièces et conversations rangées chez un autre : elles lui reviennent. */
  returned: { project: string; owner: string }[];
};

async function describeHoldings(held: SharedHoldings): Promise<SharedSummary> {
  const owners = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.id, held.returned.map((r) => r.ownerId)));
  return {
    projects: held.projects.map((p) => p.name),
    returned: held.returned.map((r) => ({
      project: r.name,
      owner: owners.find((o) => o.id === r.ownerId)?.email ?? r.ownerId,
    })),
  };
}

/**
 * Supprime un compte et ses fichiers. Refusé tant qu'il possède des données
 * partagées : la cascade les effacerait pour toute l'équipe. `shared` décrit
 * alors le transfert à faire d'abord (cf. transferUserSharedData).
 */
export async function deleteUser(
  id: string
): Promise<{ ok: true } | { ok: false; error: string; shared?: SharedSummary }> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  if (id === adminId) {
    return { ok: false, error: "Vous ne pouvez pas supprimer votre compte." };
  }
  const [target] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!target) return { ok: false, error: "Utilisateur introuvable." };

  const held = await getSharedHoldings(id);
  if (held.projects.length > 0 || held.returned.length > 0) {
    const names = [...held.projects, ...held.returned].map((p) => `« ${p.name} »`);
    return {
      ok: false,
      shared: await describeHoldings(held),
      error: `Suppression refusée : d'autres utilisateurs perdraient des données de ce compte (${names.join(", ")}). Transférez-les d'abord.`,
    };
  }

  let files: { storageKey: string; previewStorageKey: string | null }[] = [];
  const result = await unlessLastAdmin(id, async (tx) => {
    await keepOthersVersions(tx, id);
    files = await tx
      .select({
        storageKey: documents.storageKey,
        previewStorageKey: documents.previewStorageKey,
      })
      .from(documents)
      .where(eq(documents.userId, id));
    await tx.delete(users).where(eq(users.id, id));
  });
  if (!result.ok) return result;
  await deleteDocumentFiles(files);
  await recordAudit({
    userId: adminId,
    action: "user.delete",
    target: target.email,
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

/**
 * Transfère les données partagées d'un compte : ses projets partagés à
 * `heirId`, et ce qu'il a rangé dans le projet d'un autre au propriétaire de ce
 * projet. Sans projet partagé, `heirId` n'est pas utilisé.
 */
export async function transferUserSharedData(
  id: string,
  heirId: string | null
): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  heirId = heirId && canonicalId(heirId);
  const [from] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!from) return { ok: false, error: "Utilisateur introuvable." };

  const held = await getSharedHoldings(id);
  let heir: { id: string; email: string } | undefined;
  if (held.projects.length > 0) {
    if (heirId && heirId !== id) {
      [heir] = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(and(eq(users.id, heirId), eq(users.isActive, true)))
        .limit(1);
    }
    if (!heir) {
      return { ok: false, error: "Choisissez un autre utilisateur actif." };
    }
  }

  await transferSharedHoldings(held, heir?.id ?? null);
  await recordAudit({
    userId: adminId,
    action: "user.transfer",
    target: from.email,
    meta: {
      to: heir?.email ?? null,
      ...(await describeHoldings(held)),
      documents: held.documents.length,
      conversations: held.conversations.length,
    },
  });
  revalidatePath("/admin/users");
  revalidatePath("/projects");
  revalidatePath("/documents");
  revalidatePath("/chat");
  return { ok: true };
}

/**
 * Bascule le rôle d'un utilisateur (member ↔ admin). Garde-fou : un admin
 * ne peut pas se rétrograder lui-même — anti-lockout côté serveur en
 * complément du masquage du menu sur sa propre ligne côté UI.
 *
 * Garde-fou supplémentaire : on refuse de rétrograder le DERNIER admin
 * actif du cabinet — sans quoi plus personne ne peut administrer
 * l'instance.
 */
export async function setUserRole(
  id: string,
  role: "admin" | "member"
): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  if (id === adminId) {
    return {
      ok: false,
      error: "Vous ne pouvez pas changer votre propre rôle.",
    };
  }

  const [target] = await db
    .select({ email: users.email, role: users.role })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!target) return { ok: false, error: "Utilisateur introuvable." };
  if (target.role === role) return { ok: true };

  const result = await unlessLastAdmin(id, (tx) =>
    tx.update(users).set({ role }).where(eq(users.id, id))
  );
  if (!result.ok) return result;
  await recordAudit({
    userId: adminId,
    action: role === "admin" ? "user.role.promote" : "user.role.demote",
    target: target.email,
    meta: { from: target.role, to: role },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

/**
 * Modifie le quota mensuel d'un user (en centimes d'euros). `null` =
 * pas de limite. À 0 = bloqué de fait. Audit log enregistre la valeur
 * avant/après pour traçabilité cabinet.
 */
export async function updateUserQuota(
  id: string,
  monthlyQuotaCents: number | null
): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  if (monthlyQuotaCents != null) {
    if (!Number.isInteger(monthlyQuotaCents) || monthlyQuotaCents < 0) {
      return {
        ok: false,
        error: "Montant invalide — saisissez un nombre d'euros positif.",
      };
    }
    if (monthlyQuotaCents > 1_000_000_00) {
      return { ok: false, error: "Quota trop élevé (max 1 000 000 €)." };
    }
  }
  const [target] = await db
    .select({ email: users.email, monthlyQuotaCents: users.monthlyQuotaCents })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!target) return { ok: false, error: "Utilisateur introuvable." };

  await db
    .update(users)
    .set({ monthlyQuotaCents })
    .where(eq(users.id, id));
  await recordAudit({
    userId: adminId,
    action: "user.quota.update",
    target: target.email,
    meta: {
      from: target.monthlyQuotaCents,
      to: monthlyQuotaCents,
    },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function resetUserPassword(
  id: string,
  newPassword: string
): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  if (!newPassword || newPassword.length < 10) {
    return { ok: false, error: "Mot de passe trop court (10 minimum)." };
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  // Bump tokenVersion → coupe les sessions ouvertes (cf. callback jwt).
  const [target] = await db
    .update(users)
    .set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(eq(users.id, id))
    .returning({ email: users.email });
  if (!target) return { ok: false, error: "Utilisateur introuvable." };
  await recordAudit({
    userId: adminId,
    action: "user.password.reset",
    target: target.email,
  });
  return { ok: true };
}

/**
 * Retire la 2FA d'un compte dont le téléphone et les codes de secours sont
 * perdus, et coupe ses sessions. Jamais sur son propre compte : une session
 * d'administrateur volée suffirait à retirer son second facteur.
 */
export async function resetUserTwoFactor(id: string): Promise<ActionResult> {
  const { userId: adminId } = await requireAdmin();
  id = canonicalId(id);
  if (id === adminId) {
    return {
      ok: false,
      error: "Désactivez votre propre 2FA dans Paramètres, avec un code.",
    };
  }
  const [target] = await db
    .update(users)
    .set({
      totpEnabled: false,
      totpSecret: null,
      totpSecretPending: null,
      backupCodes: null,
      tokenVersion: sql`${users.tokenVersion} + 1`,
    })
    .where(eq(users.id, id))
    .returning({ email: users.email });
  if (!target) return { ok: false, error: "Utilisateur introuvable." };
  await recordAudit({
    userId: adminId,
    action: "user.totp.reset",
    target: target.email,
  });
  revalidatePath("/admin/users");
  return { ok: true };
}
