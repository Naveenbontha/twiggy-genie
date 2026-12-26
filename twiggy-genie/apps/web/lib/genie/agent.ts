import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  convertToModelMessages, dynamicTool, isStepCount, jsonSchema, streamText, toUIMessageStream, wrapLanguageModel,
  type ToolSet, type UIMessage,
} from "ai";
import type { Db, User } from "@twiggy/core";
import { createTwiggyServer } from "@twiggy/mcp";
import { checkConsent } from "./consent";
import { costUsd, type Model } from "./model";
import { instructions } from "./prompt";

const MAX_STEPS = 12;

export interface GenieMetadata { model?: string; inputTokens?: number; outputTokens?: number; costUsd?: number | null }

/** Tries the next provider when one fails before producing output, e.g. on a rate limit. */
function withFallback([first, ...rest]: Model[], onUse: (modelId: string) => void): Model {
  return wrapLanguageModel({
    model: first!,
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream, params }) => {
        const attempts = [{ id: first!.modelId, run: doStream }, ...rest.map((m) => ({ id: m.modelId, run: () => (m as typeof first & { doStream: typeof doStream }).doStream(params as never) }))];
        for (const [i, attempt] of attempts.entries()) {
          try {
            const result = await attempt.run();
            onUse(attempt.id);
            return result;
          } catch (e) {
            if (i === attempts.length - 1 || params.abortSignal?.aborted) throw e;
            console.warn(`Model ${attempt.id} failed, falling back:`, e instanceof Error ? e.message : e);
          }
        }
        throw new Error("unreachable");
      },
    },
  });
}

const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();

/** Connects to the same MCP server external clients use, over an in-memory transport. */
async function connect(db: Db, user: User) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createTwiggyServer(db, user).connect(serverSide);
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

export interface GenieRun { db: Db; user: User; messages: UIMessage[]; models: Model[]; signal?: AbortSignal }

export async function runGenie({ db, user, messages, models, signal }: GenieRun) {
  if (!models.length) throw new Error("No LLM key is configured. Set GEMINI_API_KEY, GROQ_API_KEY or OPENROUTER_API_KEY.");
  const turnStartedAt = new Date();
  const lastUserText = textOf(messages.at(-1)!);
  const client = await connect(db, user);

  const tools: ToolSet = {};
  for (const t of (await client.listTools()).tools) {
    tools[t.name] = dynamicTool({
      description: t.description,
      inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async (input) => {
        let args = (input ?? {}) as Record<string, unknown>;
        if (t.name === "place_order") {
          const consent = await checkConsent(db, user.id, String(args.confirmation_id ?? ""), lastUserText, turnStartedAt);
          if (!consent.ok) return { error: { code: "USER_CONFIRMATION_REQUIRED", message: consent.reason, details: {} } };
          args = { ...args, confirm_high_value: consent.highValue };
        }
        const result = await client.callTool({ name: t.name, arguments: args });
        const text = (result.content as { text?: string }[])[0]?.text ?? "";
        if (!result.isError) return result.structuredContent;
        try { return JSON.parse(text); } catch { return { error: { code: "INVALID_ARGUMENTS", message: text, details: {} } }; }
      },
    });
  }

  let usedModel = models[0]!.modelId;
  const result = streamText({
    model: withFallback(models, (id) => { usedModel = id; }),
    instructions: await instructions(db, user),
    messages: await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true }),
    tools,
    stopWhen: isStepCount(MAX_STEPS),
    temperature: 0.2,
    maxRetries: 3,
    abortSignal: signal,
    onEnd: () => void client.close(),
    onError: ({ error }) => { console.error("Genie:", error); void client.close(); },
    onAbort: () => void client.close(),
  });
  return toUIMessageStream({
    stream: result.stream,
    sendReasoning: false,
    messageMetadata: ({ part }): GenieMetadata | undefined => {
      if (part.type !== "finish") return;
      const { inputTokens, outputTokens } = part.totalUsage;
      return { model: usedModel, inputTokens, outputTokens, costUsd: costUsd(usedModel, inputTokens, outputTokens) };
    },
    onError: () => "Genie could not finish that reply. Nothing was ordered beyond what the cart and orders show. Please try again.",
  });
}
