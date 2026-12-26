import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { newId } from "./auth";
import { assertOrderable, cartView, loadCart, lockCart, touchCart, type CartState } from "./cart";
import { config } from "./config";
import type { Db } from "./db";
import { AppError } from "./errors";
import { safeLabel } from "./sanitize";
import { cartItems, carts, confirmations, orderEvents, orderItems, orders, restaurants, type Order, type OrderStatus, type User } from "./schema";

const fingerprint = (user: User, cart: CartState) => createHash("sha256").update(JSON.stringify([
  user.id, cart.version, cart.restaurant?.id, user.address, user.city,
  cart.lines.map((l) => [l.dish.id, l.quantity, l.dish.price]),
])).digest("hex");

function assertCheckout(user: User, cart: CartState) {
  if (!cart.restaurant || !cart.lines.length) throw new AppError("CART_EMPTY", "The cart is empty.");
  for (const { dish } of cart.lines) assertOrderable(user, dish, cart.restaurant);
  return cart.restaurant;
}

export async function previewOrder(db: Db, user: User) {
  return db.transaction(async (tx) => {
    await lockCart(tx, user.id);
    const cart = await loadCart(tx, user);
    assertCheckout(user, cart);
    const now = new Date();
    // Only the newest preview may be confirmed.
    await tx.update(confirmations).set({ invalidatedAt: now })
      .where(and(eq(confirmations.userId, user.id), isNull(confirmations.consumedAt), isNull(confirmations.invalidatedAt)));
    const row = {
      id: newId("cnf", 24), userId: user.id, cartVersion: cart.version, fingerprint: fingerprint(user, cart), total: cart.total,
      createdAt: now, expiresAt: new Date(now.getTime() + config.confirmationTtlSeconds * 1000),
    };
    await tx.insert(confirmations).values(row);
    return {
      confirmation_id: row.id, expires_at: row.expiresAt.toISOString(), ...cartView(cart, user), delivery_address: user.address,
      next_step: cart.total > config.highValueLimit
        ? `Show this preview and wait for the user's explicit yes. The total is above INR ${config.highValueLimit}, so ask a second time and only then call place_order with confirm_high_value true.`
        : "Show this preview and wait for the user's explicit yes before calling place_order.",
    };
  });
}

export async function placeOrder(db: Db, user: User, input: { confirmation_id: string; confirm_high_value?: boolean }) {
  // The high-value refusal is returned, not thrown, so that its marker is committed.
  const result = await db.transaction(async (tx) => {
    await lockCart(tx, user.id);
    const [c] = await tx.select().from(confirmations)
      .where(and(eq(confirmations.id, input.confirmation_id), eq(confirmations.userId, user.id)));
    const again = "Call preview_order again and show the user the new preview.";
    if (!c) throw new AppError("INVALID_CONFIRMATION", `This confirmation_id is not valid for this user. ${again}`);
    if (c.consumedAt) throw new AppError("CONFIRMATION_USED", "This confirmation_id has already been used to place an order.");
    if (c.invalidatedAt) throw new AppError("CART_CHANGED", `The cart changed, or a newer preview exists. ${again}`);
    const now = new Date();
    if (c.expiresAt <= now) throw new AppError("CONFIRMATION_EXPIRED", `This confirmation_id has expired. ${again}`);

    const cart = await loadCart(tx, user);
    const restaurant = assertCheckout(user, cart);
    if (fingerprint(user, cart) !== c.fingerprint) throw new AppError("CART_CHANGED", `Prices, address or items changed since the preview. ${again}`);

    if (cart.total > config.highValueLimit && !input.confirm_high_value) {
      await tx.update(confirmations).set({ highValuePromptedAt: now }).where(eq(confirmations.id, c.id));
      return new AppError("HIGH_VALUE_CONFIRMATION_REQUIRED",
        `The total is INR ${cart.total}, above INR ${config.highValueLimit}. Ask the user to confirm this amount again, then retry with confirm_high_value true.`,
        { total: cart.total, limit: config.highValueLimit });
    }

    const order: Order = {
      id: newId("ord"), userId: user.id, restaurantId: restaurant.id, confirmationId: c.id, status: "PLACED",
      total: cart.total, address: user.address, etaMinutes: cart.etaMinutes!, placedAt: now,
    };
    await tx.update(confirmations).set({ consumedAt: now }).where(eq(confirmations.id, c.id));
    await tx.insert(orders).values(order);
    await tx.insert(orderItems).values(cart.lines.map((l) => ({ orderId: order.id, dishId: l.dish.id, name: l.dish.name, unitPrice: l.dish.price, quantity: l.quantity })));
    await tx.insert(orderEvents).values({ orderId: order.id, status: "PLACED", at: now });
    await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    await tx.update(carts).set({ restaurantId: null }).where(eq(carts.userId, user.id));
    await touchCart(tx, user.id);
    return order.id;
  });
  if (result instanceof AppError) throw result;
  return trackOrder(db, user, result);
}

/* ---------- lifecycle simulator ---------- */

const FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const isFinal = (s: OrderStatus) => s === "DELIVERED" || s === "CANCELLED";

/**
 * Moves an order to where the clock says it should be. The status is a function of time,
 * so the background loop and any read give the same answer, even after a serverless pause.
 */
async function advance(tx: Db, orderId: string): Promise<Order> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!order || isFinal(order.status)) return order!;
  const stepMs = config.simStepSeconds * 1000;
  const target = Math.min(FLOW.length - 1, Math.floor((Date.now() - order.placedAt.getTime()) / stepMs));
  const current = FLOW.indexOf(order.status as (typeof FLOW)[number]);
  if (target <= current) return order;
  await tx.insert(orderEvents).values(FLOW.slice(current + 1, target + 1).map((status, i) => ({
    orderId, status, at: new Date(order.placedAt.getTime() + (current + 1 + i) * stepMs),
  }))).onConflictDoNothing();
  const status = FLOW[target]!;
  await tx.update(orders).set({ status }).where(eq(orders.id, orderId));
  return { ...order, status };
}

export async function advanceAllOrders(db: Db) {
  const active = await db.select({ id: orders.id }).from(orders).where(notInArray(orders.status, ["DELIVERED", "CANCELLED"]));
  for (const { id } of active) await db.transaction((tx) => advance(tx, id));
}

async function ownedOrderId(db: Db, user: User, orderId?: string): Promise<string> {
  const [row] = await db.select({ id: orders.id }).from(orders)
    .where(and(eq(orders.userId, user.id), orderId ? eq(orders.id, orderId) : undefined)).orderBy(desc(orders.placedAt)).limit(1);
  if (!row) throw new AppError("ORDER_NOT_FOUND", orderId ? "You have no order with that id." : "You have no orders yet.");
  return row.id;
}

/** With no id, tracks the user's most recent order. */
export async function trackOrder(db: Db, user: User, orderId?: string) {
  const id = await ownedOrderId(db, user, orderId);
  const order = await db.transaction((tx) => advance(tx, id));
  const [items, events, [restaurant]] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, id)),
    db.select().from(orderEvents).where(eq(orderEvents.orderId, id)).orderBy(asc(orderEvents.at)),
    db.select().from(restaurants).where(eq(restaurants.id, order.restaurantId)),
  ]);
  return {
    order_id: id, status: order.status, restaurant: safeLabel(restaurant!.name), total: order.total, currency: "INR" as const,
    items: items.map((i) => ({ dish_id: i.dishId, name: safeLabel(i.name), quantity: i.quantity, unit_price: i.unitPrice })),
    delivery_address: order.address, eta_minutes: order.etaMinutes, placed_at: order.placedAt.toISOString(),
    can_cancel: order.status === "PLACED" || order.status === "ACCEPTED",
    history: events.map((e) => ({ status: e.status, at: e.at.toISOString() })),
  };
}

export async function cancelOrder(db: Db, user: User, orderId: string) {
  const id = await ownedOrderId(db, user, orderId);
  await db.transaction(async (tx) => {
    const order = await advance(tx, id);
    if (order.status !== "PLACED" && order.status !== "ACCEPTED")
      throw new AppError("NOT_CANCELLABLE", `This order is ${order.status} and can no longer be cancelled.`, { status: order.status });
    await tx.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, id));
    await tx.insert(orderEvents).values({ orderId: id, status: "CANCELLED", at: new Date() });
  });
  return trackOrder(db, user, id);
}

export async function listOrders(db: Db, user: User, limit = 10) {
  const rows = await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt)).limit(limit);
  return Promise.all(rows.map((r) => trackOrder(db, user, r.id)));
}

/** What this user tends to order, from delivered or active orders only. */
export async function usuals(db: Db, user: User) {
  const recent = await db.select().from(orders).where(and(eq(orders.userId, user.id), notInArray(orders.status, ["CANCELLED"])))
    .orderBy(desc(orders.placedAt)).limit(30);
  if (!recent.length) return [];
  const [items, places] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, recent.map((o) => o.id))),
    db.select().from(restaurants).where(inArray(restaurants.id, recent.map((o) => o.restaurantId))),
  ]);
  return places.map((r) => {
    const theirs = new Set(recent.filter((o) => o.restaurantId === r.id).map((o) => o.id));
    const counts = new Map<string, { dish_id: string; name: string; times: number }>();
    for (const i of items) if (theirs.has(i.orderId)) {
      const entry = counts.get(i.dishId) ?? { dish_id: i.dishId, name: safeLabel(i.name), times: 0 };
      entry.times += 1;
      counts.set(i.dishId, entry);
    }
    return { restaurant_id: r.id, restaurant: safeLabel(r.name), orders: theirs.size, dishes: [...counts.values()].sort((a, b) => b.times - a.times).slice(0, 3) };
  }).sort((a, b) => b.orders - a.orders).slice(0, 5);
}
