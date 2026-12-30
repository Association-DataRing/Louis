import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { skills, type Skill } from "@/db/schema";

/**
 * Helper utilisé par le détecteur côté /api/chat. Sans auto-seed —
 * retourne [] si l'utilisateur n'a rien créé.
 * Hors d'un fichier "use server", qui l'exposerait au navigateur.
 */
export async function getEnabledSkills(userId: string): Promise<Skill[]> {
  return await db
    .select()
    .from(skills)
    .where(and(eq(skills.userId, userId), eq(skills.enabled, true)));
}
