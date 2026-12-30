import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  conversations,
  documentFolders,
  messages,
  pipelineAgents,
  pipelines,
  projects,
  providerKeys,
  workflows,
} from "@/db/schema";
import { seedPresetsForUser } from "@/lib/orchestrator";
import { auditAdminAccess, resolveProjectAccess } from "@/lib/projects/access";
import { listAttachableDocuments } from "@/lib/search/lists";
import { listEnabledModels } from "@/lib/providers/enabled-models";
import { getEnabledSkills } from "@/lib/skills/enabled";
import type { ProviderType } from "@/lib/providers/catalog";
import { ProviderQuickAdd } from "@/components/provider-quick-add";
import { ChatShell } from "./chat-shell";

type Search = {
  id?: string;
  project?: string;
  pipeline?: string;
  prompt?: string;
};

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const userId = session.user.id;

  const sp = await searchParams;
  const currentId = sp.id;
  const projectIdFromUrl = sp.project ?? null;

  // Si l'URL contient ?project=X, on vérifie qu'il appartient bien à
  // l'utilisateur et on récupère son nom pour l'afficher en breadcrumb.
  let projectContext: { id: string; name: string } | null = null;
  if (projectIdFromUrl) {
    // Autorise propriétaire, membre ou admin (collaboration). Le projet
    // appartient au propriétaire, mais un collaborateur peut y démarrer une
    // conversation rattachée.
    const access = await resolveProjectAccess(userId, projectIdFromUrl);
    if (access) {
      await auditAdminAccess(userId, access);
      const [proj] = await db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(eq(projects.id, projectIdFromUrl))
        .limit(1);
      if (proj) projectContext = proj;
    }
  }

  const activeKeys = await db
    .select({
      id: providerKeys.id,
      label: providerKeys.label,
      type: providerKeys.type,
      isDefault: providerKeys.isDefault,
      baseUrl: providerKeys.baseUrl,
    })
    .from(providerKeys)
    .where(
      and(eq(providerKeys.userId, userId), eq(providerKeys.isActive, true))
    )
    .orderBy(desc(providerKeys.isDefault), desc(providerKeys.createdAt));

  if (activeKeys.length === 0) {
    return <NoProviderState />;
  }

  // Garantit que l'utilisateur dispose au moins des pipelines presets,
  // semés à la volée si c'est sa première visite sur /chat ou /board.
  let pipelineRows = await db
    .select()
    .from(pipelines)
    .where(eq(pipelines.userId, userId))
    .orderBy(asc(pipelines.isPreset), asc(pipelines.name));

  if (pipelineRows.length === 0) {
    await seedPresetsForUser(userId);
    pipelineRows = await db
      .select()
      .from(pipelines)
      .where(eq(pipelines.userId, userId))
      .orderBy(asc(pipelines.isPreset), asc(pipelines.name));
  }

  // Charge tous les agents en une requête puis regroupe — utile car la
  // panel live a besoin de connaître les agents de la pipeline sélectionnée
  // sans round-trip au moment du clic.
  const allAgents =
    pipelineRows.length > 0
      ? await db
          .select({
            id: pipelineAgents.id,
            pipelineId: pipelineAgents.pipelineId,
            role: pipelineAgents.role,
            label: pipelineAgents.label,
          })
          .from(pipelineAgents)
          .where(
            inArray(
              pipelineAgents.pipelineId,
              pipelineRows.map((p) => p.id)
            )
          )
          .orderBy(asc(pipelineAgents.position))
      : [];

  // Modèles ajoutés par l'utilisateur dans /settings/models/library —
  // source de vérité du picker. Si l'utilisateur a 0 row, listEnabled
  // auto-seed avec MODEL_CATALOG (cas premier login).
  const enabledRows = await listEnabledModels(userId);
  const enabledModels = enabledRows.map((r) => ({
    providerType: r.providerType as ProviderType,
    modelId: r.modelId,
    label: r.label ?? r.modelId,
    hint: r.hint,
  }));

  const pipelineList = pipelineRows.map((p) => {
    const agents = allAgents.filter((a) => a.pipelineId === p.id);
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      isPreset: p.isPreset,
      agentCount: agents.length,
      mode: (p.mode ?? "sequential") as
        | "sequential"
        | "council"
        | "parallel"
        | "iterative"
        | "maestro",
      rounds: p.rounds ?? null,
      agents: agents.map((a) => ({
        id: a.id,
        role: a.role,
        label: a.label,
      })),
    };
  });

  // Picker du trombone : documents perso + documents des projets partagés
  // (où l'utilisateur est collaborateur), pour pouvoir les joindre au chat. Les
  // plus récents d'emblée, les autres par la recherche du picker.
  const docList = await listAttachableDocuments(userId);

  // Dossiers de l'utilisateur — pour afficher l'arborescence réelle dans le
  // picker du trombone (dossiers + sous-dossiers via parentFolderId).
  const folderList = await db
    .select({
      id: documentFolders.id,
      name: documentFolders.name,
      parentFolderId: documentFolders.parentFolderId,
    })
    .from(documentFolders)
    .where(eq(documentFolders.userId, userId))
    .orderBy(asc(documentFolders.name));

  const workflowList = await db
    .select({
      id: workflows.id,
      name: workflows.name,
      description: workflows.description,
      prompt: workflows.prompt,
    })
    .from(workflows)
    .where(eq(workflows.userId, userId))
    .orderBy(asc(workflows.name));

  let initialMessages: {
    id: string;
    role: string;
    content: string;
    parts: import("@/db/schema").SavedPart[] | null;
    metadata: unknown;
  }[] = [];
  let initialProviderKeyId = activeKeys[0].id;
  let initialModelId: string | null = null;
  let initialPipelineId = sp.pipeline ?? null;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  // Si on charge une conversation existante, on hérite de SON projectId pour
  // le breadcrumb. Sinon on prend celui de l'URL (?project=X).
  let conversationProjectContext = projectContext;
  if (currentId) {
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, currentId))
      .limit(1);
    if (!conv) redirect("/chat");
    // Autorisation : propriétaire de la conversation, ou collaborateur d'un
    // projet partagé auquel la conversation est rattachée.
    if (conv.userId !== userId) {
      const access = conv.projectId
        ? await resolveProjectAccess(userId, conv.projectId)
        : null;
      if (!access) redirect("/chat");
      await auditAdminAccess(userId, access);
    }
    if (conv.providerKeyId && activeKeys.some((k) => k.id === conv.providerKeyId)) {
      initialProviderKeyId = conv.providerKeyId;
      // Le modèle va avec sa clé : celui d'un collègue, ou d'une clé supprimée,
      // partirait chez un fournisseur qui ne le connaît pas.
      initialModelId = conv.modelId;
    }
    initialPipelineId = conv.pipelineId;
    if (conv.projectId) {
      const [p] = await db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(eq(projects.id, conv.projectId))
        .limit(1);
      if (p) conversationProjectContext = p;
    }
    const rows = await db
      .select({
        id: messages.id,
        role: messages.role,
        content: messages.content,
        parts: messages.parts,
        metadata: messages.metadata,
        inputTokens: messages.inputTokens,
        outputTokens: messages.outputTokens,
      })
      .from(messages)
      .where(eq(messages.conversationId, currentId))
      .orderBy(messages.createdAt);
    initialMessages = rows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      parts: r.parts ?? null,
      metadata: r.metadata ?? null,
    }));
    totalInputTokens = rows.reduce((n, r) => n + (r.inputTokens ?? 0), 0);
    totalOutputTokens = rows.reduce((n, r) => n + (r.outputTokens ?? 0), 0);
  }

  // H4 : mapping slug → libellé des compétences activées, pour afficher
  // « Compétence appliquée : X » quand le détecteur en déclenche une.
  const skillLabels = Object.fromEntries(
    (await getEnabledSkills(userId)).map((s) => [s.slug, s.name] as const)
  );

  // routeKey fait repartir ChatShell de zéro quand l'utilisateur change de
  // conversation via la sidebar (navigation soft Next sinon ne ré-init pas le
  // state interne de useChat).
  return (
    <ChatShell
      skillLabels={skillLabels}
      routeKey={currentId ?? `new-${projectIdFromUrl ?? ""}-${sp.pipeline ?? ""}-${sp.prompt ? "p" : ""}`}
      providerKeys={activeKeys}
      initialProviderKeyId={initialProviderKeyId}
      initialModelId={initialModelId}
      initialConversationId={currentId ?? null}
      initialProjectId={
        currentId ? null : projectContext?.id ?? null
      }
      initialPipelineId={initialPipelineId}
      initialPrompt={currentId ? null : sp.prompt ?? null}
      projectContext={conversationProjectContext}
      initialMessages={initialMessages}
      availableDocuments={docList}
      folders={folderList}
      workflows={workflowList}
      pipelines={pipelineList}
      enabledModels={enabledModels}
      initialUsage={{
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
      }}
    />
  );
}

async function NoProviderState() {
  const t = await getTranslations("chat");
  return (
    <main className="grid min-h-full place-items-center px-6 py-12">
      <div className="w-full max-w-md text-center motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300">
        <h1 className="font-heading text-3xl tracking-tight">
          {t("noProvider.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-sm text-muted-foreground">
          {t("noProvider.description")}
        </p>
        <div className="mt-8 flex flex-col items-center gap-3">
          <ProviderQuickAdd />
          <Link
            href="/settings/providers"
            className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {t("noProvider.allProvidersLink")}
          </Link>
        </div>
      </div>
    </main>
  );
}
