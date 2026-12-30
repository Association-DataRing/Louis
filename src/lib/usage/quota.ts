import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { conversations, messages, usageEvents, users } from "@/db/schema";
import { aggregateCosts } from "@/lib/providers/pricing";

/**
 * Début du mois courant (00:00 heure locale serveur), borne de période pour
 * l'enforcement de quota (getMonthlySpendCents).
 */
function currentMonthStart(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/** Réponses antérieures à la première écriture du registre. */
const beforeLedger = and(
  eq(messages.role, "assistant"),
  sql`${messages.createdAt} < coalesce((select min(created_at) from usage_events), 'infinity')`
);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Recopie dans le registre la consommation qui n'est que dans les messages. À
 * faire avant de changer le propriétaire d'une conversation : sinon le nouveau
 * hérite de la dépense de l'ancien. Sans effet la seconde fois.
 */
export async function sealLegacyUsage(tx: Tx): Promise<void> {
  await tx.execute(sql`
    insert into usage_events (user_id, source, model_id, input_tokens, output_tokens, created_at)
    select ${conversations.userId}, 'chat', ${messages.modelId},
           coalesce(${messages.inputTokens}, 0), coalesce(${messages.outputTokens}, 0), ${messages.createdAt}
    from ${messages} inner join ${conversations} on ${conversations.id} = ${messages.conversationId}
    where ${beforeLedger}
      and (${messages.inputTokens} > 0 or ${messages.outputTokens} > 0)
  `);
}

/**
 * Consommation, une ligne par appel. SOURCE UNIQUE du blocage 402 ET des
 * montants affichés (page usage, dashboard, admin), pour qu'ils concordent.
 *
 * Avant la première écriture du registre `usage_events` (mise à jour d'une
 * instance existante), la consommation n'existe que dans les messages.
 */
export async function usageRows(filter: { userId?: string; since?: Date }) {
  const { userId, since } = filter;
  const [ledger, legacy] = await Promise.all([
    db
      .select({
        modelId: usageEvents.modelId,
        inputTokens: usageEvents.inputTokens,
        outputTokens: usageEvents.outputTokens,
      })
      .from(usageEvents)
      .where(
        and(
          userId ? eq(usageEvents.userId, userId) : undefined,
          since ? gte(usageEvents.createdAt, since) : undefined
        )
      ),
    db
      .select({
        modelId: messages.modelId,
        inputTokens: messages.inputTokens,
        outputTokens: messages.outputTokens,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          beforeLedger,
          userId ? eq(conversations.userId, userId) : undefined,
          since ? gte(messages.createdAt, since) : undefined
        )
      ),
  ]);
  return [...ledger, ...legacy];
}

/**
 * Dépense IA du mois courant en centimes. Convention historique : EUR et USD
 * additionnés 1:1, imprécis sur la devise, mais c'est la règle du plafond.
 */
export async function getMonthlySpendCents(userId: string): Promise<number> {
  const totals = aggregateCosts(
    await usageRows({ userId, since: currentMonthStart() })
  );
  return Math.round((totals.EUR + totals.USD) * 100);
}

/** Dépassement du plafond mensuel, ou null si l'utilisateur peut continuer. */
export async function getQuotaExceeded(
  userId: string
): Promise<{ spentCents: number; quotaCents: number } | null> {
  const quotaCents = await getUserMonthlyQuotaCents(userId);
  if (quotaCents == null) return null;
  const spentCents = await getMonthlySpendCents(userId);
  return spentCents >= quotaCents ? { spentCents, quotaCents } : null;
}

export const QUOTA_MESSAGE =
  "Quota mensuel atteint. Contactez l'administrateur de votre cabinet pour le relever ou attendez le mois suivant.";

/** Plafond mensuel (centimes) défini par l'admin, ou null si aucun. */
export async function getUserMonthlyQuotaCents(
  userId: string
): Promise<number | null> {
  const [row] = await db
    .select({ monthlyQuotaCents: users.monthlyQuotaCents })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.monthlyQuotaCents ?? null;
}
