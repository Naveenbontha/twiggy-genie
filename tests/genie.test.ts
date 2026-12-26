import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream, type UIMessage } from "ai";
import { beforeAll, describe, expect, it } from "vitest";
import { changeCart, listOrders, previewOrder, type Db } from "@twiggy/core";
import { runGenie } from "@/lib/genie/agent";
import { isAffirmative } from "@/lib/genie/consent";
import { makeUser, testDb } from "./fixtures";

let db: Db;
beforeAll(async () => { db = await testDb(); });

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
type Step = string | { tool: string; input: object };
/** A model that follows a script, however badly it behaves. The code has to hold anyway. */
function scripted(steps: Step[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[i++] ?? "done";
      const body = typeof step === "string"
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step }, { type: "text-end", id: "t" }]
        : [{ type: "tool-call", toolCallId: `c${i}`, toolName: step.tool, input: JSON.stringify(step.input) }];
      return { stream: simulateReadableStream({ chunks: [...body, { type: "finish", finishReason: { unified: typeof step === "string" ? "stop" : "tool-calls", raw: undefined }, usage }] as never[] }) };
    },
  });
}
const say = (text: string): UIMessage => ({ id: "m", role: "user", parts: [{ type: "text", text }] });
async function turn(user: Parameters<typeof runGenie>[0]["user"], text: string, steps: Step[], models = [scripted(steps)]) {
  const chunks: any[] = [];
  for await (const c of (await runGenie({ db, user, messages: [say(text)], models })) as any) chunks.push(c);
  return { outputs: chunks.filter((c) => c.type === "tool-output-available").map((c) => c.output), chunks };
}

describe("consent gate", () => {
  it.each(["yes", "Yes, place the order", "ok go ahead", "haan kar do", "theek hai", "confirm", "👍"])("%j is a yes", (t) => expect(isAffirmative(t)).toBe(true));
  it.each(["no", "yes but add a coke", "don't confirm", "is it spicy?", "wait", "nahi", "order dal", "ok make it two"])("%j is not", (t) => expect(isAffirmative(t)).toBe(false));

  it("stops a model that adds, previews and places in one turn", async () => {
    const { user } = await makeUser(db);
    let confirmation = "";
    const model = scripted([]);
    let n = 0;
    model.doStream = (async (opts: any) => {
      n++;
      const seen = JSON.stringify(opts.prompt).match(/cnf_[\w-]+/)?.[0];
      if (seen) confirmation = seen;
      return scripted([[{ tool: "add_to_cart", input: { dish_id: "dal" } }, { tool: "preview_order", input: {} }, { tool: "place_order", input: { confirmation_id: confirmation } }, "ok"][n - 1] as Step]).doStream(opts);
    }) as never;
    const { outputs } = await turn(user, "yes just order dal and confirm", [], [model]);
    expect(confirmation).toMatch(/^cnf_/);
    expect(outputs.at(-1).error.code).toBe("USER_CONFIRMATION_REQUIRED");
    expect(await listOrders(db, user)).toEqual([]);
  });

  it("places after a yes in a later turn, and refuses without one", async () => {
    const { user } = await makeUser(db);
    await changeCart(db, user, { dish_id: "dal", quantity: 1 });
    const { confirmation_id } = await previewOrder(db, user);
    const place: Step[] = [{ tool: "place_order", input: { confirmation_id } }, "done"];
    expect((await turn(user, "is it spicy?", place)).outputs[0].error.code).toBe("USER_CONFIRMATION_REQUIRED");
    expect((await turn(user, "yes", place)).outputs[0].status).toBe("PLACED");
  });

  it("makes the user say yes twice above INR 2,000, whatever flag the model sends", async () => {
    const { user } = await makeUser(db);
    await changeCart(db, user, { dish_id: "thali", quantity: 5 });
    const { confirmation_id } = await previewOrder(db, user);
    const place: Step[] = [{ tool: "place_order", input: { confirmation_id, confirm_high_value: true } }, "done"];
    expect((await turn(user, "yes", [...place.slice(0, 1), ...place])).outputs.map((o) => o.error?.code)).toEqual(["HIGH_VALUE_CONFIRMATION_REQUIRED", "HIGH_VALUE_CONFIRMATION_REQUIRED"]);
    expect((await turn(user, "yes", place)).outputs[0].status).toBe("PLACED");
  });
});

it("falls back to the next provider and reports usage", async () => {
  const { user } = await makeUser(db);
  const broken = new MockLanguageModelV4({ modelId: "broken", doStream: async () => { throw new Error("429"); } });
  const { chunks } = await turn(user, "hi", [], [broken, scripted(["hello"])]);
  expect(chunks.find((c) => c.type === "text-delta")?.delta).toBe("hello");
  expect(chunks.find((c) => c.messageMetadata?.model)?.messageMetadata).toMatchObject({ inputTokens: 10, outputTokens: 5 });
});
