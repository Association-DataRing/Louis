import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  documents,
  modelSettings,
  projects,
  providerKeys,
  workflows,
} from "@/db/schema";
import { listAccessibleProjectIds } from "@/lib/projects/access";
import { listConversations } from "@/lib/search/lists";
import { SidebarContent } from "./sidebar-content";
import { MobileNav } from "./mobile-nav";
import { CommandPalette } from "./command-palette";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const user = {
    name: session.user.name,
    email: session.user.email,
    role: session.user.role,
  };

  // Projets accessibles en partage (où l'utilisateur est collaborateur) :
  // affichés dans la liste des projets (menu « déplacer vers »), comme la
  // sidebar affiche les conversations de ces projets.
  const { owned, member } = await listAccessibleProjectIds(session.user.id);
  const accessibleProjectIds = [...owned, ...member];

  const [convPage, projectList, docList, workflowList, providerCount, modelCount] = await Promise.all([
    listConversations(session.user.id),
    accessibleProjectIds.length > 0
      ? db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(inArray(projects.id, accessibleProjectIds))
          .orderBy(asc(projects.name))
      : Promise.resolve([] as { id: string; name: string }[]),
    db
      .select({
        id: documents.id,
        filename: documents.filename,
        folderId: documents.folderId,
      })
      .from(documents)
      .where(eq(documents.userId, session.user.id))
      .orderBy(desc(documents.createdAt))
      .limit(50),
    db
      .select({ id: workflows.id, name: workflows.name })
      .from(workflows)
      .where(eq(workflows.userId, session.user.id))
      .orderBy(asc(workflows.name)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(providerKeys)
      .where(
        and(
          eq(providerKeys.userId, session.user.id),
          eq(providerKeys.isActive, true)
        )
      )
      .then((r) => r[0]?.n ?? 0),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(modelSettings)
      .where(
        and(
          eq(modelSettings.userId, session.user.id),
          eq(modelSettings.enabled, true)
        )
      )
      .then((r) => r[0]?.n ?? 0),
  ]);

  const convList = convPage.items;

  // Parcours de prise en main affiché dans la sidebar tant qu'il n'est pas
  // complété. Document et conversation se déduisent des listes déjà chargées.
  const onboarding = {
    provider: providerCount > 0,
    model: modelCount > 0,
    document: docList.length > 0,
    conversation: convList.length > 0,
  };

  const t = await getTranslations("common");

  return (
    <div className="h-dvh bg-background flex flex-col md:flex-row overflow-hidden">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground focus:shadow-md"
      >
        {t("skipToContent")}
      </a>
      <aside className="hidden md:flex shrink-0">
        <SidebarContent
          user={user}
          conversations={convList}
          hasMoreConversations={convPage.hasMore}
          projects={projectList}
          onboarding={onboarding}
        />
      </aside>
      <MobileNav
        user={user}
        conversations={convList}
        hasMoreConversations={convPage.hasMore}
        projects={projectList}
        onboarding={onboarding}
      />
      <main
        id="main"
        tabIndex={-1}
        className="flex-1 min-w-0 min-h-0 overflow-y-auto outline-none"
      >
        {children}
      </main>
      <CommandPalette
        conversations={convList}
        projects={projectList.map((p) => ({ id: p.id, label: p.name }))}
        documents={docList}
        workflows={workflowList.map((w) => ({ id: w.id, label: w.name }))}
        isAdmin={session.user.role === "admin"}
      />
    </div>
  );
}
