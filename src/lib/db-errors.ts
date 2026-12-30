/**
 * Vrai si `err` vient de la contrainte d'unicité `constraint`. Drizzle enveloppe
 * l'erreur de Postgres : son nom est dans `cause`, jamais dans le message.
 */
export function violates(err: unknown, constraint: string): boolean {
  for (let e = err; e instanceof Error; e = e.cause) {
    if ((e as { constraint_name?: string }).constraint_name === constraint) {
      return true;
    }
  }
  return false;
}
