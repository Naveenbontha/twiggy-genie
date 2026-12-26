import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db";
import { cities, dishes, restaurants } from "./schema";

export interface Catalog { restaurants: (typeof restaurants.$inferInsert)[]; dishes: (typeof dishes.$inferInsert)[] }

/** The published dataset files, field for field. */
export const datasetRestaurant = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(), lat: z.number(), lng: z.number(),
  rating: z.number(), open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int(),
}).transform(({ open_hours, is_open, price_band, ...r }) => ({ ...r, openHours: open_hours, isOpen: is_open, priceBand: price_band }));
export const datasetDish = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5), allergens: z.array(z.string()), price: z.number().int().positive(), prep_minutes: z.number().int(), rating: z.number(),
}).transform((d) => ({
  id: d.id, restaurantId: d.restaurant_id, name: d.name, foodType: d.veg_type, jainFriendly: d.jain_friendly, spiceLevel: d.spice_level,
  allergens: d.allergens, price: d.price, prepTimeMin: d.prep_minutes, rating: d.rating,
}));

const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const excluded = (columns: string[]) => Object.fromEntries(columns.map((c) => [c, sql.raw(`excluded."${c.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}"`)]));

/** Safe to run repeatedly: upserts the catalogue and leaves users and orders alone. */
export async function seedCatalog(db: Db, catalog: Catalog) {
  const byCity = Map.groupBy(catalog.restaurants, (r) => r.city);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  await db.transaction(async (tx) => {
    await tx.insert(cities).values([...byCity].map(([name, rs]) => ({ name, lat: mean(rs.map((r) => r.lat)), lng: mean(rs.map((r) => r.lng)) })))
      .onConflictDoUpdate({ target: cities.name, set: excluded(["lat", "lng"]) });
    for (const part of chunks(catalog.restaurants, 200)) await tx.insert(restaurants).values(part)
      .onConflictDoUpdate({ target: restaurants.id, set: excluded(["name", "city", "cuisine", "description", "rating", "lat", "lng", "openHours", "isOpen", "priceBand"]) });
    for (const part of chunks(catalog.dishes, 500)) await tx.insert(dishes).values(part)
      .onConflictDoUpdate({ target: dishes.id, set: excluded(["restaurantId", "name", "price", "foodType", "jainFriendly", "spiceLevel", "allergens", "prepTimeMin", "rating"]) });
  });
}
