import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Consommation IA, en ajout seul. Les messages ne suffisent pas : régénérer ou
 * supprimer une conversation effaçait la dépense, un tour en erreur ou arrêté
 * n'était pas compté, et un projet partagé imputait tout à son propriétaire.
 */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source").$type<UsageSource>().notNull(),
    modelId: text("model_id"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("usage_events_user_idx").on(t.userId, t.createdAt),
    index("usage_events_created_idx").on(t.createdAt),
  ]
);

export type UsageSource = "chat" | "skills" | "memory" | "tabular" | "ocr";
