import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { deliveryPoint } from "./catalog";
import { config } from "./config";
import type { Db } from "./db";
import { AppError } from "./errors";
import { distanceKm, travelMinutes } from "./geo";
import { assertDishAllowed } from "./guardrails";
import { safeLabel } from "./sanitize";
import { cartItems, carts, confirmations, dishes, restaurants, type Dish, type Restaurant, type User } from "./schema";

export interface CartLine { dish: Dish; quantity: number }
export interface CartState { version: number; restaurant: Restaurant | null; lines: CartLine[]; total: number; etaMinutes: number | null }

/** Serialises every cart change and checkout for one user. */
export async function lockCart(tx: Db, userId: string) {
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart!;
}

export async function loadCart(db: Db, user: User): Promise<CartState> {
  const [head] = await db.select({ cart: carts, restaurant: restaurants }).from(carts)
    .leftJoin(restaurants, eq(restaurants.id, carts.restaurantId)).where(eq(carts.userId, user.id));
  const lines = await db.select({ dish: dishes, quantity: cartItems.quantity }).from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId)).where(eq(cartItems.userId, user.id)).orderBy(asc(cartItems.addedAt), asc(dishes.id));
  const restaurant = head!.restaurant;
  return {
    version: head!.cart.version, restaurant, lines,
    total: lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0),
    etaMinutes: restaurant && lines.length
      ? Math.max(...lines.map((l) => l.dish.prepTimeMin)) + travelMinutes(distanceKm(await deliveryPoint(db, user.city), restaurant))
      : null,
  };
}

export function cartView(cart: CartState, user: User) {
  return {
    restaurant: cart.restaurant && { restaurant_id: cart.restaurant.id, name: safeLabel(cart.restaurant.name), is_open: cart.restaurant.isOpen },
    items: cart.lines.map(({ dish, quantity }) => ({
      dish_id: dish.id, name: safeLabel(dish.name), quantity, unit_price: dish.price, line_total: dish.price * quantity, spice_level: dish.spiceLevel,
    })),
    item_count: cart.lines.reduce((n, l) => n + l.quantity, 0),
    total: cart.total, currency: "INR" as const, eta_minutes: cart.etaMinutes,
    default_budget: user.budget, over_default_budget: cart.total > user.budget,
    requires_high_value_confirmation: cart.total > config.highValueLimit,
  };
}

export const viewCart = async (db: Db, user: User) => cartView(await loadCart(db, user), user);

/** Checks that apply when adding and again, against live data, at preview and at checkout. */
export function assertOrderable(user: User, dish: Dish, restaurant: Restaurant) {
  assertDishAllowed(user, dish);
  if (!restaurant.isOpen)
    throw new AppError("RESTAURANT_CLOSED", `${safeLabel(restaurant.name)} is closed and is not accepting orders.`, { restaurant_id: restaurant.id });
  if (restaurant.city !== user.city)
    throw new AppError("OUT_OF_DELIVERY_AREA", `${safeLabel(restaurant.name)} is in ${restaurant.city} and does not deliver to ${user.city}.`, { restaurant_city: restaurant.city, user_city: user.city });
  if (!dish.available)
    throw new AppError("DISH_UNAVAILABLE", `"${safeLabel(dish.name)}" is not available right now.`, { dish_id: dish.id });
}

export interface CartChange { dish_id: string; quantity: number; mode?: "add" | "set"; replace_cart?: boolean; restaurant_id?: string }

export async function changeCart(db: Db, user: User, change: CartChange) {
  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    const [found] = await tx.select({ dish: dishes, restaurant: restaurants }).from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(eq(dishes.id, change.dish_id));
    if (!found || (change.restaurant_id && change.restaurant_id !== found.restaurant.id))
      throw new AppError("DISH_NOT_FOUND", "No such dish at that restaurant. Use a dish_id from search_restaurants or get_menu.", { dish_id: change.dish_id });
    const { dish, restaurant } = found;
    const mine = and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dish.id));
    const [line] = await tx.select().from(cartItems).where(mine);

    if (change.mode === "set" && change.quantity === 0) {
      if (!line) throw new AppError("NOT_IN_CART", `"${safeLabel(dish.name)}" is not in the cart.`, { dish_id: dish.id });
      await tx.delete(cartItems).where(mine);
    } else {
      if (change.quantity < 1) throw new AppError("VALIDATION_ERROR", 'quantity must be at least 1. To remove a dish use mode "set" with quantity 0.');
      assertOrderable(user, dish, restaurant);
      let clearing = false;
      if (cart.restaurantId && cart.restaurantId !== restaurant.id) {
        if (!change.replace_cart)
          throw new AppError("DIFFERENT_RESTAURANT", "The cart has items from another restaurant, and one order can only come from one restaurant. Ask the user, then retry with replace_cart true to start over.", { cart_restaurant_id: cart.restaurantId, dish_restaurant_id: restaurant.id });
        await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
        clearing = true;
      }
      const quantity = (change.mode === "set" || clearing ? 0 : line?.quantity ?? 0) + change.quantity;
      if (quantity > config.maxQuantityPerDish)
        throw new AppError("QUANTITY_LIMIT", `At most ${config.maxQuantityPerDish} of one dish per order.`, { requested: quantity, limit: config.maxQuantityPerDish });
      await tx.insert(cartItems).values({ userId: user.id, dishId: dish.id, quantity })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity } });
      await tx.update(carts).set({ restaurantId: restaurant.id }).where(eq(carts.userId, user.id));
    }
    if (!(await tx.select().from(cartItems).where(eq(cartItems.userId, user.id)).limit(1)).length)
      await tx.update(carts).set({ restaurantId: null }).where(eq(carts.userId, user.id));
    await touchCart(tx, user.id);
  });
  return viewCart(db, user);
}

/** Any change bumps the version and kills outstanding confirmations. */
export async function touchCart(tx: Db, userId: string) {
  await tx.update(carts).set({ version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.userId, userId));
  await tx.update(confirmations).set({ invalidatedAt: new Date() })
    .where(and(eq(confirmations.userId, userId), isNull(confirmations.consumedAt), isNull(confirmations.invalidatedAt)));
}

export async function clearCart(db: Db, user: User) {
  await db.transaction(async (tx) => {
    await lockCart(tx, user.id);
    await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    await tx.update(carts).set({ restaurantId: null }).where(eq(carts.userId, user.id));
    await touchCart(tx, user.id);
  });
  return viewCart(db, user);
}
