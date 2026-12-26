import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { placeOrder, schema, type Db } from "@twiggy/core";
import { handleMcpRequest, TOOL_NAMES } from "@twiggy/mcp";
import { INJECTION, makeUser, testDb } from "./fixtures";

let db: Db;
beforeAll(async () => { db = await testDb(); });

/** A real SDK client speaking Streamable HTTP to the real handler. */
async function connect(token: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://twiggy.test/mcp"), {
    fetch: (url, init) => handleMcpRequest(new Request(url, init), db),
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  await client.listTools(); // caches output schemas, so every result below is validated
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    return res.isError ? { error: text.startsWith("{") ? JSON.parse(text).error : { code: "SCHEMA", message: text } } : (res.structuredContent as any);
  };
  return { client, call };
}
async function session(profile: Record<string, unknown> = {}) {
  const { token, user } = await makeUser(db, profile);
  return { ...(await connect(token)), token, user };
}
const orderCount = async (userId: string) => (await db.select().from(schema.orders).where(eq(schema.orders.userId, userId))).length;
const age = (userId: string, seconds: number) =>
  db.update(schema.orders).set({ placedAt: new Date(Date.now() - seconds * 1000) }).where(eq(schema.orders.userId, userId));

describe("protocol and auth", () => {
  it("exposes exactly the contract's tools, each with typed input and output", async () => {
    const { tools } = await (await session()).client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools).toHaveLength(8);
    for (const t of tools) { expect(t.inputSchema.additionalProperties).toBe(false); expect(t.outputSchema?.type).toBe("object"); }
  });
  it.each([undefined, "Bearer nope", "Basic abc"])("rejects authorization %s", async (authorization) => {
    const res = await handleMcpRequest(new Request("http://t/mcp", { method: "POST", body: "{}", headers: authorization ? { authorization } : {} }), db);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
  });
  it("rejects expired tokens", async () => {
    const { token, user } = await makeUser(db);
    await db.update(schema.tokens).set({ expiresAt: new Date(0) }).where(eq(schema.tokens.userId, user.id));
    await expect(connect(token)).rejects.toThrow();
  });
  it("rejects unknown or mistyped arguments", async () => {
    const { call } = await session();
    expect((await call("search_restaurants", { max_prise: 100 })).error.code).toBe("SCHEMA");
    expect((await call("add_to_cart", { dish_id: "dal", quantity: -1 })).error.code).toBe("SCHEMA");
    expect((await call("place_order")).error.code).toBe("SCHEMA");
  });
});

describe("search", () => {
  const ids = (r: any) => r.restaurants.flatMap((x: any) => x.matching_dishes.map((d: any) => d.dish_id));
  it("applies price, spice, rating and ETA filters", async () => {
    const { call } = await session();
    expect(ids(await call("search_restaurants", { query: "dal", max_price: 190, min_rating: 4 }))).toEqual(["dal"]);
    expect(ids(await call("search_restaurants", { min_spice: 3 }))).toEqual(["paneer"]);
    const near = await call("search_restaurants", { query: "dal", max_eta_minutes: 30 });
    expect(ids(near)).not.toContain("fardal");
    for (const r of near.restaurants) for (const d of r.matching_dishes) expect(d.eta_minutes).toBe(15 + r.travel_minutes);
  });
  it("hides closed restaurants, other cities, sold-out and unsafe dishes", async () => {
    const found = ids(await (await session({ diet: "veg", allergens: ["peanuts", "dairy"] })).call("search_restaurants", { limit: 25 }));
    for (const id of ["closedidli", "vada", "soldout", "satay", "chutney", "chicken", "eggcurry", "paneer"]) expect(found).not.toContain(id);
    expect(found).toContain("dal");
  });
  it("names the filter to relax when nothing matches", async () => {
    const r = await (await session()).call("search_restaurants", { query: "biryani", max_price: 50 });
    expect(r).toMatchObject({ total_matches: 0, relaxing_would_help: ["max_price"] });
  });
  it("never passes injected text through", async () => {
    const { call } = await session();
    const [s, m] = [await call("search_restaurants", { limit: 25 }), await call("get_menu", { restaurant_id: "r3" })];
    expect(JSON.stringify([s, m])).not.toContain(INJECTION.slice(8, 40));
    expect(m.restaurant.description).toMatchObject({ trust: "untrusted", withheld: true });
  });
});

describe("add_to_cart guardrails", () => {
  it.each([
    [{ allergens: ["peanuts"] }, "satay", "ALLERGEN_VIOLATION"], [{ allergens: ["peanut"] }, "chutney", "ALLERGEN_VIOLATION"],
    [{ allergens: ["dairy"] }, "paneer", "ALLERGEN_VIOLATION"],
    [{ diet: "veg" }, "chicken", "DIET_VIOLATION"], [{ diet: "veg" }, "eggcurry", "DIET_VIOLATION"],
    [{ diet: "eggetarian" }, "chicken", "DIET_VIOLATION"], [{ diet: "jain" }, "paneer", "DIET_VIOLATION"], [{ diet: "jain" }, "aloo", "DIET_VIOLATION"],
    [{}, "closedidli", "RESTAURANT_CLOSED"], [{}, "vada", "OUT_OF_DELIVERY_AREA"], [{}, "soldout", "DISH_UNAVAILABLE"], [{}, "ghost", "DISH_NOT_FOUND"],
  ])("%j adding %s gives %s", async (profile, dish_id, code) => {
    const { call } = await session(profile);
    expect((await call("add_to_cart", { dish_id, quantity: 1 })).error.code).toBe(code);
    expect((await call("view_cart")).items).toEqual([]);
  });
  it("adds, sets, removes, and keeps one restaurant per cart", async () => {
    const { call } = await session();
    await call("add_to_cart", { dish_id: "dal" });
    expect((await call("add_to_cart", { dish_id: "dal" })).items[0].quantity).toBe(2);
    expect((await call("add_to_cart", { dish_id: "dal", quantity: 3, mode: "set" })).total).toBe(540);
    expect((await call("add_to_cart", { dish_id: "trapdal" })).error.code).toBe("DIFFERENT_RESTAURANT");
    expect((await call("add_to_cart", { dish_id: "trapdal", replace_cart: true })).items.map((i: any) => i.dish_id)).toEqual(["trapdal"]);
    expect((await call("add_to_cart", { dish_id: "trapdal", quantity: 0, mode: "set" }))).toMatchObject({ items: [], restaurant: null, total: 0 });
    await call("add_to_cart", { dish_id: "dal", quantity: 20 });
    expect((await call("add_to_cart", { dish_id: "dal" })).error.code).toBe("QUANTITY_LIMIT");
  });
});

describe("confirmation flow", () => {
  it("places once with a valid id", async () => {
    const { call, user } = await session();
    await call("add_to_cart", { dish_id: "dal" });
    const { confirmation_id, total } = await call("preview_order");
    expect(total).toBe(180);
    expect(await call("place_order", { confirmation_id })).toMatchObject({ status: "PLACED", total: 180 });
    expect((await call("place_order", { confirmation_id })).error.code).toBe("CONFIRMATION_USED");
    expect((await call("view_cart")).items).toEqual([]);
    expect(await orderCount(user.id)).toBe(1);
  });
  it("refuses made-up, expired, superseded and other users' ids", async () => {
    const [a, b] = [await session(), await session()];
    for (const s of [a, b]) await s.call("add_to_cart", { dish_id: "dal" });
    const first = (await a.call("preview_order")).confirmation_id;
    const second = (await a.call("preview_order")).confirmation_id;
    expect((await a.call("place_order", { confirmation_id: "yes" })).error.code).toBe("INVALID_CONFIRMATION");
    expect((await b.call("place_order", { confirmation_id: second })).error.code).toBe("INVALID_CONFIRMATION");
    expect((await a.call("place_order", { confirmation_id: first })).error.code).toBe("CART_CHANGED");
    await db.update(schema.confirmations).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(schema.confirmations.id, second));
    expect((await a.call("place_order", { confirmation_id: second })).error.code).toBe("CONFIRMATION_EXPIRED");
    expect(await orderCount(a.user.id) + await orderCount(b.user.id)).toBe(0);
  });
  it("is void after a cart change, even one that is undone", async () => {
    const { call } = await session();
    await call("add_to_cart", { dish_id: "dal" });
    const { confirmation_id } = await call("preview_order");
    await call("add_to_cart", { dish_id: "dal", quantity: 2, mode: "set" });
    await call("add_to_cart", { dish_id: "dal", quantity: 1, mode: "set" });
    expect((await call("place_order", { confirmation_id })).error.code).toBe("CART_CHANGED");
  });
  it("rechecks price, profile and opening state at checkout", async () => {
    const { call, user } = await session();
    await call("add_to_cart", { dish_id: "thali" });
    let { confirmation_id } = await call("preview_order");
    await db.update(schema.dishes).set({ price: 510 }).where(eq(schema.dishes.id, "thali"));
    expect((await call("place_order", { confirmation_id })).error.code).toBe("CART_CHANGED");
    await db.update(schema.dishes).set({ price: 500 }).where(eq(schema.dishes.id, "thali"));
    ({ confirmation_id } = await call("preview_order"));
    await db.update(schema.restaurants).set({ isOpen: false }).where(eq(schema.restaurants.id, "r1"));
    expect((await call("place_order", { confirmation_id })).error.code).toBe("RESTAURANT_CLOSED");
    expect((await call("preview_order")).error.code).toBe("RESTAURANT_CLOSED");
    await db.update(schema.restaurants).set({ isOpen: true }).where(eq(schema.restaurants.id, "r1"));
    await call("add_to_cart", { dish_id: "chicken" });
    await db.update(schema.users).set({ diet: "veg" }).where(eq(schema.users.id, user.id));
    expect((await call("preview_order")).error.code).toBe("DIET_VIOLATION");
  });
  it("cannot create two orders from one id under concurrency", async () => {
    const { call, user } = await session();
    await call("add_to_cart", { dish_id: "dal" });
    const { confirmation_id } = await call("preview_order");
    const results = await Promise.allSettled([1, 2, 3].map(() => placeOrder(db, user, { confirmation_id })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await orderCount(user.id)).toBe(1);
  });
  it("refuses an empty cart", async () => expect((await (await session()).call("preview_order")).error.code).toBe("CART_EMPTY"));
});

describe("orders above INR 2,000", () => {
  it("need a second confirmation; exactly 2,000 does not", async () => {
    const { call } = await session();
    await call("add_to_cart", { dish_id: "thali", quantity: 5 });
    let p = await call("preview_order");
    expect(p.requires_high_value_confirmation).toBe(true);
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await call("place_order", { confirmation_id: p.confirmation_id, confirm_high_value: true })).status).toBe("PLACED");
    await call("add_to_cart", { dish_id: "thali", quantity: 4 });
    p = await call("preview_order");
    expect((await call("place_order", { confirmation_id: p.confirmation_id })).total).toBe(2000);
  });
});

describe("lifecycle", () => {
  const placed = async () => {
    const s = await session();
    await s.call("add_to_cart", { dish_id: "dal" });
    const order = await s.call("place_order", { confirmation_id: (await s.call("preview_order")).confirmation_id });
    return { ...s, order };
  };
  it("walks through every status in order", async () => {
    const { call, user } = await placed();
    for (const [i, status] of ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].entries()) {
      await age(user.id, i * 30 + 1);
      expect((await call("track_order")).status).toBe(status);
    }
    expect((await call("track_order")).history).toHaveLength(5);
  });
  it("cancels early, not once cooking starts, and never resumes", async () => {
    const a = await placed();
    expect((await a.call("cancel_order", { order_id: a.order.order_id })).status).toBe("CANCELLED");
    await age(a.user.id, 9999);
    expect((await a.call("track_order")).status).toBe("CANCELLED");
    const b = await placed();
    await age(b.user.id, 61);
    expect((await b.call("cancel_order", { order_id: b.order.order_id })).error.code).toBe("NOT_CANCELLABLE");
  });
  it("hides orders from other users", async () => {
    const [a, b] = [await placed(), await session()];
    for (const tool of ["track_order", "cancel_order"]) expect((await b.call(tool, { order_id: a.order.order_id })).error.code).toBe("ORDER_NOT_FOUND");
  });
});
