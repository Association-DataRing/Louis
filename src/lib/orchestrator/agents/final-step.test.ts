import { createOpenAI } from "@ai-sdk/openai";
import { generateText, stepCountIs, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { finalStep } from "./default";

/** Corps de la requête envoyée au dernier pas d'une boucle de 2 pas. */
async function lastRequest(endpointAndModel: string) {
  const bodies: Record<string, unknown>[] = [];
  const openai = createOpenAI({
    apiKey: "x",
    baseURL: "http://test/v1",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      const first = bodies.length === 1;
      return Response.json({
        id: "1",
        created: 0,
        model: "m",
        choices: [
          {
            index: 0,
            finish_reason: first ? "tool_calls" : "stop",
            message: first
              ? {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "c1",
                      type: "function",
                      function: { name: "chercher", arguments: "{}" },
                    },
                  ],
                }
              : { role: "assistant", content: "Conclusion" },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    },
  });
  await generateText({
    model: openai.chat("m"),
    prompt: "question",
    tools: {
      chercher: tool({ inputSchema: z.object({}), execute: async () => "ok" }),
    },
    stopWhen: stepCountIs(2),
    prepareStep: ({ stepNumber }) =>
      stepNumber >= 1 ? finalStep(endpointAndModel) : {},
  });
  expect(bodies).toHaveLength(2);
  expect(bodies[0].tools).toHaveLength(1);
  return bodies[1];
}

describe("finalStep", () => {
  it.each(["https://api.deepseek.com/v1 v4-pro", " deepseek/deepseek-chat"])(
    "DeepSeek (%s) : aucun outil dans la dernière requête",
    async (target) => {
      const body = await lastRequest(target);
      expect(body.tools).toBeUndefined();
      expect(body.tool_choice).toBeUndefined();
    }
  );

  it("autres modèles : outils déclarés mais interdits", async () => {
    const body = await lastRequest("http://localhost:11434/v1 qwen3");
    expect(body.tools).toHaveLength(1);
    expect(body.tool_choice).toBe("none");
  });
});
