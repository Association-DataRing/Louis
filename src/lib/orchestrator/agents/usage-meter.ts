import type { LanguageModelUsage, ModelMessage } from "ai";
import { estimateMessagesTokens } from "../context-budget";
import { estimateTokensFromChars } from "../cost-estimate";
import type { AgentContext } from "../types";

type Chunk = { type: string; text?: string; delta?: string };

/**
 * Consommation d'un agent, pas par pas. Le SDK ne donne aucun compte pour un pas
 * interrompu (Stop, panne du fournisseur) : on estime alors ce qui a été envoyé
 * et reçu, sinon il suffirait d'arrêter une réponse juste avant la fin pour ne
 * jamais atteindre le plafond.
 */
export function meterUsage(
  ctx: AgentContext,
  modelId: string,
  system: string | undefined
) {
  let inputTokens = 0;
  let received = 0;
  const settle = () => {
    if (received > 0) {
      ctx.onUsage?.({
        modelId,
        inputTokens,
        outputTokens: estimateTokensFromChars(received),
      });
    }
    received = 0;
  };
  return {
    stepStarts(messages: ModelMessage[]) {
      inputTokens =
        estimateMessagesTokens(messages) +
        estimateTokensFromChars(system?.length ?? 0);
      received = 0;
    },
    callbacks: {
      onChunk: ({ chunk }: { chunk: Chunk }) => {
        received += (chunk.text ?? chunk.delta ?? "").length;
      },
      onStepFinish: ({ usage }: { usage: LanguageModelUsage }) => {
        received = 0;
        ctx.onUsage?.({ modelId, ...usage });
      },
      onAbort: settle,
      onError: settle,
    },
  };
}
