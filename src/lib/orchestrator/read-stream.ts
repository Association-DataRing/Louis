import type { TextStreamPart, ToolSet, UIMessageChunk } from "ai";

/**
 * Lit un flux de l'AI SDK jusqu'au bout et rend le vrai résultat.
 *
 * Le SDK n'échoue pas de lui-même : une erreur du fournisseur (429, coupure)
 * n'est qu'un élément du flux, `.text` rend alors "" ou un début de réponse, et
 * `.usage` ne compte que le dernier pas. Ici l'erreur est relancée, l'usage est
 * la somme des pas, et le texte est celui du dernier pas qui en contient.
 */
export async function readStream(stream: {
  fullStream: AsyncIterable<TextStreamPart<ToolSet>>;
}): Promise<{ value: string; inputTokens: number; outputTokens: number }> {
  let value = "";
  let current = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let failure: { error: unknown } | null = null;

  for await (const part of stream.fullStream) {
    if (part.type === "start-step") current = "";
    else if (part.type === "text-delta") {
      current += part.text;
      if (current.trim()) value = current;
    } else if (part.type === "finish-step") {
      inputTokens += part.usage.inputTokens ?? 0;
      outputTokens += part.usage.outputTokens ?? 0;
    } else if (part.type === "error") failure ??= { error: part.error };
    else if (part.type === "abort") {
      failure ??= {
        error: new DOMException("Génération interrompue.", "AbortError"),
      };
    }
  }

  if (failure) throw failure.error;
  return { value, inputTokens, outputTokens };
}

/**
 * Flux destiné au client, sans ses erreurs : ni les éléments `error`, ni le
 * rejet du flux lui-même quand la connexion est coupée. `readStream`, qui lit le
 * même flux en parallèle, les relance.
 */
export function withoutErrors(
  stream: ReadableStream<UIMessageChunk>
): ReadableStream<UIMessageChunk> {
  const reader = stream.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return controller.close();
          if (value.type !== "error") return controller.enqueue(value);
        }
      } catch {
        controller.close();
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}
