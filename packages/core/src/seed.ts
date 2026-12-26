import { sql } from "drizzle-orm";
import type { Db } from "./db";
import { cities, dishes, restaurants } from "./schema";

export interface Catalog { restaurants: (typeof restaurants.$inferInsert)[]; dishes: (typeof dishes.$inferInsert)[] }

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
      .onConflictDoUpdate({ target: restaurants.id, set: excluded(["name", "city", "area", "cuisines", "description", "rating", "lat", "lng", "isOpen"]) });
    for (const part of chunks(catalog.dishes, 500)) await tx.insert(dishes).values(part)
      .onConflictDoUpdate({ target: dishes.id, set: excluded(["restaurantId", "name", "description", "cuisine", "category", "price", "foodType", "jainFriendly", "spiceLevel", "allergens", "prepTimeMin", "rating", "available"]) });
  });
}
