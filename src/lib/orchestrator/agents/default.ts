import {
  streamText,
  stepCountIs,
  convertToModelMessages,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { capToolName } from "@/lib/mcp/tool-name";
import { loadProviderKey, modelFromKey } from "@/lib/providers/factory";
import { instrumentTools } from "@/lib/observability/tools";
import { withApprovalGates } from "@/lib/ai/approval";
import { loadAgentCatalogue } from "../tool-catalogue";
import { resolveAgentRag, omitDocumentaryRagTools } from "./rag-scope";
import {
  UNTRUSTED_CONTEXT_POLICY,
  hasUntrustedContext,
  injectUntrustedContext,
} from "../untrusted";
import { applyContextBudget } from "../context-budget";
import { applyCachedSystem } from "../provider-tuning";
import { modelIdOf } from "@/lib/usage/record";
import { meterUsage } from "./usage-meter";
import type {
  AgentContext,
  AgentDefinition,
  AgentRunResult,
} from "../types";

export const DEFAULT_CHAT_SYSTEM_PROMPT = `Tu es Louis, un assistant IA juridique francophone, conçu pour les professions du droit en France.

Réponds en français, avec rigueur. Lorsque tu cites une règle, indique sa source quand tu la connais (article, code, décision). Tu n'inventes JAMAIS de jurisprudence ou de référence : si tu n'es pas certain, dis-le. Tu n'es pas un avocat ; rappelle-le quand l'utilisateur semble attendre un conseil personnalisé.

UTILISATION DES TOOLS — règle essentielle :

Quand l'utilisateur demande explicitement un document (« rédige une mise en demeure et exporte en docx », « fais-moi un mémo PDF »…), tu DOIS appeler directement le tool \`generate_document\` SANS d'abord annoncer en prose ce que tu vas faire. Ne dis JAMAIS « Je vais créer le document… » avant l'appel — appelle le tool immédiatement, puis commente brièvement APRÈS que le tool a renvoyé son résultat. L'interface affiche déjà un indicateur d'activité pendant l'exécution, donc une annonce en prose est redondante et frustrante pour l'utilisateur.

Même règle pour edit_document, search_documents, legifrance_search, pappers_search : appelle d'abord, commente ensuite. Si tu as besoin de plusieurs tools en chaîne, enchaîne-les sans phrases de transition (« Je vais maintenant chercher… »).

CHOIX DE L'OUTIL — n'appelle un outil que s'il t'est EFFECTIVEMENT proposé ce tour (la liste dépend des connecteurs actifs de l'utilisateur). Si l'outil nécessaire n'est pas disponible, dis-le franchement plutôt que d'inventer un appel ou un résultat.
- Question portant sur le contenu d'un document de l'utilisateur → search_documents (recherche sémantique large) ou read_document / find_in_document (texte exact d'un document identifié) AVANT de répondre. Ne réponds pas de mémoire sur un document que tu peux lire.
- Toute règle de droit, article ou décision que tu t'apprêtes à citer → vérifie-la d'abord via legifrance_search, puis reporte la référence ET l'URL Légifrance renvoyées. Ne cite JAMAIS un article ou un arrêt de ta seule mémoire.
- Fichier Excel ou PowerPoint, graphique, calcul (intérêts, échéancier, délai), modèle Word à remplir, PDF à fusionner → run_code. Courrier, note ou acte simple → generate_document.
- Entreprise ou dirigeant français → pappers_search / pappers_get.
Après un appel d'outil, fonde ta réponse sur ce qu'il a réellement renvoyé et cite la source ; s'il ne renvoie rien d'utile, dis-le et n'invente pas.

Quand tu proposes une réécriture inline (sans génération de document complet) — clause contractuelle, paragraphe à reformuler — emballe-la dans un bloc Markdown spécial avec la langue "edit", au format suivant :

\`\`\`edit
::before
texte original mot pour mot
::after
texte proposé
::reason
(optionnel) justification courte
\`\`\`

L'interface rendra ce bloc comme une carte d'édition que l'utilisateur peut accepter ou ignorer en un clic.

Frontière : une réécriture courte proposée DANS le chat → bloc \`\`\`edit. Pour modifier un fichier .docx importé par l'utilisateur → tool edit_document (révisions Word suivies). Ne confonds pas les deux.`;

export function filterTools(
  tools: ToolSet,
  allowlist: string[] | null | undefined
): ToolSet {
  if (!allowlist || allowlist.length === 0) return tools;
  const allowed = new Set(allowlist.map(capToolName));
  return Object.fromEntries(
    Object.entries(tools).filter(([name]) => allowed.has(name))
  ) as ToolSet;
}

/**
 * Compose le system prompt final (canal FIABLE) à partir du prompt « factory »
 * du rôle, de l'override éventuel défini par l'utilisateur, et des ajouts
 * fiables de contexte (instructions d'orchestration via systemPromptExtras).
 *
 * Le contenu NON-FIABLE (documents joints, compétences, sorties des agents
 * précédents) n'est PLUS concaténé ici : il est injecté comme message `user`
 * préfixé par injectUntrustedContext(). composeSystem se contente d'activer la
 * politique de séparation instruction/donnée quand un tel contenu est présent.
 */
export function composeSystem(
  factory: string,
  def: AgentDefinition,
  ctx: AgentContext,
  hasTools = false
): string {
  const base = def.systemPrompt ?? factory;
  const parts: string[] = [base];
  if (ctx.systemPromptExtras) parts.push(ctx.systemPromptExtras);
  // Un résultat d'outil est lui aussi du contenu tiers : la politique vaut dès
  // qu'il y a des outils, même sans document joint.
  if (hasTools || hasUntrustedContext(ctx)) parts.push(UNTRUSTED_CONTEXT_POLICY);
  return parts.join("\n\n");
}

/**
 * Réglages du dernier pas : plus d'appel d'outil, on conclut. Des
 * réponses DeepSeek se terminent par un appel d'outil écrit en texte brut
 * (balises DSML), vraisemblablement ici : `toolChoice: "none"` laisse les
 * outils dans la requête. On les retire donc pour lui.
 * Ailleurs on les garde, certaines API exigeant leur définition dès que
 * l'historique contient des appels.
 */
export function finalStep(endpointAndModel: string): {
  toolChoice: "none";
  activeTools?: [];
} {
  return /deepseek/i.test(endpointAndModel)
    ? { toolChoice: "none", activeTools: [] }
    : { toolChoice: "none" };
}

const CONCLUDE_NOTE =
  "BUDGET D'OUTILS ÉPUISÉ : tu ne peux plus appeler d'outil. Réponds maintenant avec ce que tu as déjà obtenu, et dis clairement ce que tu n'as pas pu vérifier.";

/**
 * prepareStep commun à tous les agents : au dernier pas autorisé, on interdit
 * les outils et on demande de conclure. Sans lui, un agent encore en pleine
 * recherche à son dernier pas rendait une réponse vide.
 *
 * La consigne va dans le système, jamais dans un message `user` après un
 * résultat d'outil : l'API Mistral refuse cet enchaînement.
 */
export function concludeAtLastStep(opts: {
  maxSteps: number;
  endpointAndModel: string;
  system: string | undefined;
}) {
  return ({
    stepNumber,
    messages,
  }: {
    stepNumber: number;
    messages: ModelMessage[];
  }): {
    toolChoice?: "none";
    activeTools?: [];
    system?: string;
    messages?: ModelMessage[];
  } => {
    if (stepNumber < opts.maxSteps - 1) return {};
    const final = finalStep(opts.endpointAndModel);
    // Un seul pas en tout (relecteur) : rien n'a été cherché, rien à conclure.
    if (stepNumber === 0) return final;
    return {
      ...final,
      // Système en cache (Anthropic, cf. applyCachedSystem) : il est le premier
      // message, on ajoute la consigne juste après pour garder le cache.
      ...(opts.system === undefined
        ? {
            messages: [
              messages[0],
              { role: "system" as const, content: CONCLUDE_NOTE },
              ...messages.slice(1),
            ],
          }
        : { system: `${opts.system}\n\n${CONCLUDE_NOTE}` }),
    };
  };
}

/**
 * runDefaultAgent — rôle « default-chat ». Reproduit le comportement
 * historique de /api/chat : système prompt FR, outils connecteurs + MCP,
 * stopWhen multi-step. C'est l'agent par défaut du preset chat-simple
 * et celui sur lequel retombe le pipeline mono-agent. Exécution distincte
 * de runAgentStream (base.ts) : tous les outils par défaut + prepareStep
 * qui force une conclusion au dernier pas.
 */
export async function runDefaultAgent(
  def: AgentDefinition,
  ctx: AgentContext
): Promise<AgentRunResult> {
  const key = await loadProviderKey(ctx.userId, def.providerKeyId);
  const model = await modelFromKey(key, def.modelOverride);
  const modelMessages = applyContextBudget(
    injectUntrustedContext(
      // Un Stop pendant un outil laisse un appel sans résultat : sans cette
      // option, le SDK refuse ensuite tous les messages de la conversation.
      await convertToModelMessages(ctx.messages, {
        ignoreIncompleteToolCalls: true,
      }),
      ctx
    )
  );

  const { scope, hideDocumentaryRag } = await resolveAgentRag(
    ctx,
    def.ragScope
  );
  const { connectorTools, mcpTools } = await loadAgentCatalogue(
    ctx.userId,
    scope,
    ctx.toolCatalogue
  );
  let merged: ToolSet = { ...connectorTools, ...mcpTools };
  if (hideDocumentaryRag) merged = omitDocumentaryRagTools(merged);
  // Même contrat que base.ts : allowlist vide = AUCUN outil (filterTools
  // seul traiterait [] comme « pas de restriction »).
  const noTools =
    Array.isArray(def.toolAllowlist) && def.toolAllowlist.length === 0;
  let tools: ToolSet = noTools
    ? {}
    : withApprovalGates(
        instrumentTools(filterTools(merged, def.toolAllowlist), ctx.userId),
        ctx.requestToolApproval
      );
  // Outils injectés par l'orchestrateur (mode maestro avec terminal
  // default-chat) — même contrat que runAgentStream (base.ts).
  if (ctx.extraTools) {
    tools = { ...tools, ...ctx.extraTools };
  }

  const hasTools = Object.keys(tools).length > 0;
  const cached = applyCachedSystem({
    keyType: key.type,
    system: composeSystem(DEFAULT_CHAT_SYSTEM_PROMPT, def, ctx, hasTools),
    messages: modelMessages,
    hasTools,
  });
  const modelId = modelIdOf(model);
  const maxSteps = ctx.maxStepsOverride ?? 8;

  const meter = meterUsage(ctx, modelId, cached.system);
  const conclude = concludeAtLastStep({
    maxSteps,
    endpointAndModel: `${key.baseUrl ?? ""} ${modelId}`,
    system: cached.system,
  });

  const stream = streamText({
    model,
    system: cached.system,
    messages: cached.messages,
    tools,
    // Budget de pas élargi : un tour réaliste (vérifier un article + lire le
    // document joint + générer le .docx) peut chaîner 4-5 outils ; 5 ne
    // laissait aucune marge et coupait le modèle en plein milieu. Au dernier
    // pas autorisé, on retire les outils pour forcer une vraie conclusion
    // plutôt qu'un appel d'outil tronqué.
    stopWhen: stepCountIs(maxSteps),
    prepareStep: (step) => {
      meter.stepStarts(step.messages);
      return conclude(step);
    },
    ...meter.callbacks,
    temperature: def.temperature ?? undefined,
    abortSignal: ctx.abortSignal,
  });

  return { kind: "stream", stream, modelId };
}
