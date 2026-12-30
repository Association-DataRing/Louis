import { createOpenAI } from "@ai-sdk/openai";
import { generateText, stepCountIs, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { concludeAtLastStep, finalStep } from "./default";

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

describe("concludeAtLastStep", () => {
  const history = [
    { role: "system" as const, content: "cache" },
    { role: "user" as const, content: "question" },
  ];

  it("laisse les pas précédents libres", () => {
    const step = concludeAtLastStep({ maxSteps: 3, endpointAndModel: "m", system: "S" });
    expect(step({ stepNumber: 1, messages: history })).toEqual({});
  });

  it("demande de conclure dans le système, sans message user après un outil", () => {
    const step = concludeAtLastStep({ maxSteps: 3, endpointAndModel: "m", system: "S" });
    const last = step({ stepNumber: 2, messages: history });
    expect(last).toMatchObject({
      toolChoice: "none",
      system: expect.stringMatching(/^S\n\nBUDGET D'OUTILS ÉPUISÉ/),
    });
    expect(last).not.toHaveProperty("messages");
  });

  it("ne dit rien à un agent qui n'a droit qu'à un pas (relecteur)", () => {
    const step = concludeAtLastStep({ maxSteps: 1, endpointAndModel: "m", system: "S" });
    expect(step({ stepNumber: 0, messages: history })).toEqual({
      toolChoice: "none",
    });
  });

  it("garde le système en cache en tête (Anthropic)", () => {
    const step = concludeAtLastStep({
      maxSteps: 2,
      endpointAndModel: "m",
      system: undefined,
    });
    const { messages } = step({ stepNumber: 1, messages: history });
    expect(messages?.map((m) => m.role)).toEqual(["system", "system", "user"]);
    expect(messages?.[0]).toBe(history[0]);
  });
});
