import { inspect } from "node:util";
import { DrizzleQueryError } from "drizzle-orm/errors";

/**
 * Next.js écrit lui-même les erreurs non rattrapées dans les journaux, et
 * celle-ci contient les paramètres de la requête : le texte d'un document ou
 * d'une question. On garde la requête, la pile et la cause.
 */
Object.defineProperty(DrizzleQueryError.prototype, inspect.custom, {
  value(this: DrizzleQueryError) {
    const stack = this.stack ?? "";
    const trace = stack.slice(stack.indexOf(this.message) + this.message.length);
    return `Failed query: ${this.query}\nparams: [masqués]${trace}\ncause: ${inspect(this.cause)}`;
  },
});
