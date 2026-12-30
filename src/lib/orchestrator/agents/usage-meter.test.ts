import { streamText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { expect, it } from "vitest";
import { meterUsage } from "./usage-meter";
import type { AgentContext } from "../types";

/** Réponse en flux de 40 caractères, avec le compte exact à la toute fin. */
async function run(stopAfter: number | null) {
  const seen: { inputTokens?: number; outputTokens?: number }[] = [];
  const abort = new AbortController();
  const openai = createOpenAI({
    apiKey: "x",
    baseURL: "http://test/v1",
    fetch: async (_url, init) => {
      const lines = [
        ...Array.from({ length: 4 }, () => ({ delta: { content: "dix lettre" } })),
        { delta: {}, finish_reason: "stop" },
      ].map((c) => ({ id: "1", created: 0, model: "m", choices: [{ index: 0, ...c }] }));
      const usage = { choices: [], usage: { prompt_tokens: 500, completion_tokens: 7, total_tokens: 507 } };
      return new Response(
        new ReadableStream({
          async start(c) {
            const send = (o: object) =>
              c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(o)}\n\n`));
            init?.signal?.addEventListener("abort", () => c.error(init.signal!.reason));
            for (const line of lines) {
              if (init?.signal?.aborted) return;
              send(line);
              await new Promise((r) => setTimeout(r, 15));
            }
            if (init?.signal?.aborted) return;
            send(usage);
            c.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } }
      );
    },
  });
  const ctx = { onUsage: (u: object) => seen.push(u) } as unknown as AgentContext;
  const meter = meterUsage(ctx, "m", "s".repeat(400));
  const result = streamText({
    model: openai.chat("m"),
    system: "s".repeat(400),
    prompt: "question",
    abortSignal: abort.signal,
    prepareStep: ({ messages }) => {
      meter.stepStarts(messages);
      return {};
    },
    ...meter.callbacks,
  });
  let chunks = 0;
  for await (const text of result.textStream) {
    if (text && ++chunks === stopAfter) abort.abort();
  }
  return seen;
}

it("prend le compte du fournisseur quand la réponse va au bout", async () => {
  expect(await run(null)).toMatchObject([{ inputTokens: 500, outputTokens: 7 }]);
});

it("estime une réponse arrêtée en route au lieu de la compter pour rien", async () => {
  const seen = await run(3);
  expect(seen).toHaveLength(1);
  expect(seen[0].inputTokens).toBeGreaterThan(50);
  expect(seen[0].outputTokens).toBeGreaterThan(3);
});
