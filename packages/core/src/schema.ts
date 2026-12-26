import { sql } from "drizzle-orm";
import {
  boolean, check, doublePrecision, index, integer, pgEnum, pgTable, primaryKey, text, timestamp,
} from "drizzle-orm/pg-core";

export const dietEnum = pgEnum("diet", ["veg", "nonveg", "jain", "eggetarian"]);
export const foodTypeEnum = pgEnum("food_type", ["veg", "egg", "nonveg"]);
export const tokenKindEnum = pgEnum("token_kind", ["session", "mcp", "eval"]);
export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export const orderStatusEnum = pgEnum("order_status", ORDER_STATUSES);

const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ---------- catalogue (seeded, read-only at runtime) ---------- */

export const cities = pgTable("cities", {
  name: text("name").primaryKey(),
  // Centroid of the city's restaurants; the default delivery point for its users.
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
});

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull().references(() => cities.name),
  area: text("area").notNull().default(""),
  cuisines: text("cuisines").array().notNull(),
  // Untrusted: written by restaurants, some contain prompt injections. See sanitize.ts.
  description: text("description").notNull().default(""),
  rating: doublePrecision("rating").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  isOpen: boolean("is_open").notNull(),
}, (t) => [index("restaurants_city_idx").on(t.city)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  cuisine: text("cuisine").notNull().default(""),
  category: text("category").notNull().default(""),
  price: integer("price").notNull(),
  foodType: foodTypeEnum("food_type").notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: text("allergens").array().notNull(),
  prepTimeMin: integer("prep_time_min").notNull(),
  rating: doublePrecision("rating"),
  available: boolean("available").notNull().default(true),
}, (t) => [index("dishes_restaurant_idx").on(t.restaurantId), check("dish_price_positive", sql`${t.price} > 0`)]);

/* ---------- identity ---------- */

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").unique(), // null for eval users
  passwordHash: text("password_hash"),
  name: text("name").notNull().default(""),
  address: text("address").notNull().default(""),
  city: text("city").notNull().references(() => cities.name),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull(),
  budget: integer("budget").notNull(),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: ts("locked_until"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const tokens = pgTable("tokens", {
  tokenHash: text("token_hash").primaryKey(), // sha-256; the raw token is never stored
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: tokenKindEnum("kind").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("tokens_user_idx").on(t.userId)]);

/* ---------- commerce ---------- */

// One cart per user, so the user id is the key and no cart id can be guessed or shared.
export const carts = pgTable("carts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  version: integer("version").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const cartItems = pgTable("cart_items", {
  userId: text("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
  addedAt: ts("added_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.dishId] }), check("cart_quantity_positive", sql`${t.quantity} > 0`)]);

export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cartVersion: integer("cart_version").notNull(),
  // sha-256 over user, version, dishes, quantities, prices and address.
  fingerprint: text("fingerprint").notNull(),
  total: integer("total").notNull(),
  createdAt: ts("created_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  highValuePromptedAt: ts("high_value_prompted_at"),
  invalidatedAt: ts("invalidated_at"),
  consumedAt: ts("consumed_at"),
}, (t) => [index("confirmations_user_idx").on(t.userId)]);

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  // Unique: even a race cannot turn one confirmation into two orders.
  confirmationId: text("confirmation_id").notNull().unique().references(() => confirmations.id),
  status: orderStatusEnum("status").notNull(),
  total: integer("total").notNull(),
  address: text("address").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  placedAt: ts("placed_at").notNull(),
}, (t) => [index("orders_user_idx").on(t.userId, t.placedAt), index("orders_status_idx").on(t.status)]);

export const orderItems = pgTable("order_items", {
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  name: text("name").notNull(),
  unitPrice: integer("unit_price").notNull(),
  quantity: integer("quantity").notNull(),
}, (t) => [primaryKey({ columns: [t.orderId, t.dishId] })]);

export const orderEvents = pgTable("order_events", {
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  status: orderStatusEnum("status").notNull(),
  at: ts("at").notNull(),
}, (t) => [primaryKey({ columns: [t.orderId, t.status] })]);

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type User = typeof users.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type Diet = User["diet"];
