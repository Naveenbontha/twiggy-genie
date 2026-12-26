import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export type Model = Exclude<LanguageModel, string>;

/** USD per million tokens. Override with LLM_PRICE_INPUT and LLM_PRICE_OUTPUT for other models. */
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
};
export function costUsd(model: string, inputTokens = 0, outputTokens = 0): number | null {
  const { LLM_PRICE_INPUT: i, LLM_PRICE_OUTPUT: o } = process.env;
  const price = i && o ? { input: Number(i), output: Number(o) } : PRICES[model];
  return price ? (inputTokens * price.input + outputTokens * price.output) / 1e6 : null;
}

/** Every provider with a key, in order. Later ones are fallbacks when an earlier one is rate limited. */
export function modelChain(): Model[] {
  const env = process.env;
  const chain: Model[] = [];
  if (env.GEMINI_API_KEY) chain.push(createGoogle({ apiKey: env.GEMINI_API_KEY })(env.GEMINI_MODEL || "gemini-3.8-flash"));
  if (env.GROQ_API_KEY) chain.push(createGroq({ apiKey: env.GROQ_API_KEY })(env.GROQ_MODEL || "openai/gpt-oss-120b"));
  if (env.OPENROUTER_API_KEY && env.OPENROUTER_MODEL) chain.push(createOpenAICompatible({
    name: "openrouter", apiKey: env.OPENROUTER_API_KEY, baseURL: env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1", includeUsage: true,
  })(env.OPENROUTER_MODEL));
  return chain;
}
export const modelNames = () => modelChain().map((m) => m.modelId);
