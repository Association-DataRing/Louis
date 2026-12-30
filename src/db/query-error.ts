import { inspect } from "node:util";
import { DrizzleQueryError } from "drizzle-orm/errors";

/**
 * Next.js écrit lui-même les erreurs non rattrapées dans les journaux, et
 * celle-ci contient les paramètres de la requête : le texte d'un document ou
 * d'une question. On garde la requête, la pile et l'essentiel de la cause : son
 * champ `detail` peut citer la ligne entière, et le message d'une erreur de
 * donnée (codes 22…) la valeur refusée.
 */
Object.defineProperty(DrizzleQueryError.prototype, inspect.custom, {
  value(this: DrizzleQueryError) {
    const stack = this.stack ?? "";
    const trace = stack.slice(stack.indexOf(this.message) + this.message.length);
    const { code = "", message, constraint_name: constraint = "" } =
      (this.cause ?? {}) as Error & { code?: string; constraint_name?: string };
    const reason = code.startsWith("22") ? "donnée refusée" : message;
    return `Failed query: ${this.query}\nparams: [masqués]${trace}\ncause: ${code} ${reason} ${constraint}`;
  },
});
