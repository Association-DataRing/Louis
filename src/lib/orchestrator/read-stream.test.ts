import { createOpenAI } from "@ai-sdk/openai";
import { stepCountIs, streamText, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readStream } from "./read-stream";
import { isRetryableError } from "./retry";

const chunk = (delta: object, finish: string | null = null) => ({
  id: "1",
  object: "chat.completion.chunk",
  created: 0,
  model: "m",
  choices: [{ index: 0, delta, finish_reason: finish }],
});
const usage = (input: number, output: number) => ({
  ...chunk({}),
  choices: [],
  usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output },
});
const call = {
  tool_calls: [
    { index: 0, id: "c", type: "function", function: { name: "chercher", arguments: "{}" } },
  ],
};

type Reply = object[] | { status: number };

/** Vrai streamText contre un faux serveur, une réponse par pas. */
function run(replies: Reply[], cutAfter?: number) {
  let step = 0;
  const openai = createOpenAI({
    apiKey: "x",
    baseURL: "http://test/v1",
    fetch: async () => {
      const reply = replies[step++];
      if (!Array.isArray(reply)) {
        return Response.json(
          { error: { message: "Rate limit exceeded" } },
          { status: reply.status }
        );
      }
      const last = step === replies.length;
      let i = 0;
      return new Response(
        new ReadableStream({
          pull(c) {
            if (last && i === cutAfter) c.error(new TypeError("terminated"));
            else if (i < reply.length)
              c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(reply[i++])}\n\n`));
            else c.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } }
      );
    },
  });
  return readStream(
    streamText({
      model: openai.chat("m"),
      prompt: "question",
      maxRetries: 0,
      onError: () => {},
      stopWhen: stepCountIs(5),
      tools: {
        chercher: tool({ inputSchema: z.object({}), execute: async () => "ok" }),
      },
    })
  );
}

describe("readStream", () => {
  it("additionne la consommation de tous les pas", async () => {
    const r = await run([
      [chunk(call, "tool_calls"), usage(1000, 10)],
      [chunk(call, "tool_calls"), usage(1000, 10)],
      [chunk({ content: "Réponse" }, "stop"), usage(1000, 30)],
    ]);
    expect(r).toEqual({ value: "Réponse", inputTokens: 3000, outputTokens: 50 });
  });

  it("garde le dernier texte quand l'agent s'arrête sur un outil", async () => {
    const steps = Array.from({ length: 5 }, (_, i) => [
      chunk({ content: i === 1 ? "Note utile" : "" }),
      chunk(call, "tool_calls"),
      usage(1, 1),
    ]);
    expect((await run(steps)).value).toBe("Note utile");
  });

  it("relance un 429, même après des pas réussis, et il est réessayable", async () => {
    for (const replies of [
      [{ status: 429 }],
      [[chunk(call, "tool_calls"), usage(1, 1)], { status: 429 }],
    ] as Reply[][]) {
      const err = await run(replies).catch((e) => e);
      expect(err.message).toBe("Rate limit exceeded");
      expect(isRetryableError(err)).toBe(true);
    }
  });

  it("ne prend pas un début de réponse coupé pour une réponse", async () => {
    const words = ["Le ", "bail ", "est ", "nul"].map((w) => chunk({ content: w }));
    const err = await run([words], 3).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(isRetryableError(err)).toBe(true);
  });
});
