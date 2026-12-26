import { and, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "./db";
import { AppError } from "./errors";
import { distanceKm, travelMinutes } from "./geo";
import { dietAllows, dishAllergens, dishViolations } from "./guardrails";
import { safeLabel, untrusted } from "./sanitize";
import { cities, dishes, restaurants, type Diet, type Dish, type Restaurant, type User } from "./schema";

export interface SearchFilters {
  query?: string; cuisine?: string; diet?: Diet; max_price?: number; min_rating?: number;
  min_spice?: number; max_spice?: number; max_eta_minutes?: number; include_closed?: boolean; limit?: number;
}

export async function deliveryPoint(db: Db, city: string) {
  const [row] = await db.select().from(cities).where(eq(cities.name, city));
  return row!;
}

export function dishView(dish: Dish, travel: number) {
  return {
    dish_id: dish.id, name: safeLabel(dish.name), price: dish.price,
    food_type: dish.foodType, jain_friendly: dish.jainFriendly, spice_level: dish.spiceLevel,
    allergens: dishAllergens(dish), rating: dish.rating,
    prep_minutes: dish.prepTimeMin, eta_minutes: dish.prepTimeMin + travel,
  };
}

export function restaurantView(r: Restaurant, km: number) {
  return {
    restaurant_id: r.id, name: safeLabel(r.name), city: r.city, cuisine: safeLabel(r.cuisine),
    rating: r.rating, price_band: r.priceBand, is_open: r.isOpen, open_hours: r.openHours,
    distance_km: Math.round(km * 10) / 10, travel_minutes: travelMinutes(km),
    description: untrusted(r.description),
  };
}

const STOP = new Set("a an and the of for with some something anything food dish dishes order get me i want from in near good best please my to under dinner lunch breakfast meal vegetarian jain spicy mild light quick cheap".split(" "));
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/['’\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

/** Share of query words found, so "paneer biryani" ranks full matches above partial ones. */
function relevance(query: string[], haystack: string[]): number {
  if (!query.length) return 1;
  return query.filter((q) => haystack.some((h) => h === q || (q.length > 3 && h.startsWith(q)))).length / query.length;
}

export async function searchRestaurants(db: Db, user: User, f: SearchFilters) {
  const here = await deliveryPoint(db, user.city);
  const rows = await db.select().from(restaurants).where(and(
    eq(restaurants.city, user.city),
    f.include_closed ? undefined : eq(restaurants.isOpen, true),
    f.min_rating === undefined ? undefined : gte(restaurants.rating, f.min_rating),
  ));
  const menu = rows.length
    ? await db.select().from(dishes).where(inArray(dishes.restaurantId, rows.map((r) => r.id)))
    : [];
  const byRestaurant = Map.groupBy(menu, (d) => d.restaurantId);
  const query = words(f.query ?? "").filter((w) => !STOP.has(w));
  const cuisine = words(f.cuisine ?? "");

  const run = (skip?: keyof SearchFilters) => {
    const on = <K extends keyof SearchFilters>(k: K) => (k === skip ? undefined : f[k]);
    return rows.flatMap((r) => {
      const km = distanceKm(here, r);
      const travel = travelMinutes(km);
      const rWords = words(`${r.name} ${r.cuisine}`);
      const matches = (byRestaurant.get(r.id) ?? []).flatMap((d) => {
        if (dishViolations(user, d).length) return []; // never suggest what add_to_cart would refuse
        const diet = on("diet");
        if (diet && !dietAllows(diet, d)) return [];
        if (d.price > (on("max_price") ?? Infinity)) return [];
        if (d.spiceLevel < (on("min_spice") ?? 0) || d.spiceLevel > (on("max_spice") ?? Infinity)) return [];
        if (d.prepTimeMin + travel > (on("max_eta_minutes") ?? Infinity)) return [];
        if (cuisine.length && skip !== "cuisine" && relevance(cuisine, words(r.cuisine)) < 1) return [];
        const score = skip === "query" ? 1 : relevance(query, [...words(d.name), ...rWords]);
        return score > 0 ? [{ d, score }] : [];
      });
      if (!matches.length) return [];
      const best = Math.max(...matches.map((m) => m.score));
      const top = matches.filter((m) => m.score === best).sort((a, b) => b.d.rating - a.d.rating || a.d.price - b.d.price);
      return [{ r, km, travel, best, top }];
    });
  };

  const hits = run().sort((a, b) => b.best - a.best || b.r.rating - a.r.rating || a.km - b.km);
  const bestScore = hits[0]?.best ?? 0;
  const kept = hits.filter((h) => h.best === bestScore);
  // On an empty result, say which single filter is to blame so the caller can offer a real alternative.
  const relaxable = (["max_price", "max_eta_minutes", "min_spice", "max_spice", "cuisine", "query", "diet"] as const).filter((k) => f[k] !== undefined);
  // Better matches the profile rules out, so the caller can say why instead of guessing.
  const excluded = query.length ? menu.flatMap((d) => {
    const why = dishViolations(user, d);
    return why.length && relevance(query, words(d.name)) >= Math.max(bestScore, 0.01) ? [{ name: safeLabel(d.name), reasons: why.map((v) => v.code as string), allergens: dishAllergens(d) }] : [];
  }) : [];
  return {
    city: user.city,
    applied_profile: { diet: user.diet, allergens: user.allergens, default_budget: user.budget },
    total_matches: kept.length,
    exact_match: bestScore === 1,
    restaurants: kept.slice(0, f.limit ?? 8).map((h) => ({
      ...restaurantView(h.r, h.km),
      eta_minutes: Math.min(...h.top.map((m) => m.d.prepTimeMin)) + h.travel,
      matching_dish_count: h.top.length,
      matching_dishes: h.top.slice(0, 5).map((m) => dishView(m.d, h.travel)),
    })),
    excluded_by_profile: excluded.slice(0, 3),
    relaxing_would_help: kept.length ? [] : relaxable.filter((k) => run(k).length > 0),
  };
}

export async function getRestaurant(db: Db, id: string): Promise<Restaurant> {
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, id));
  if (!r) throw new AppError("RESTAURANT_NOT_FOUND", "No restaurant has that id.", { restaurant_id: id });
  return r;
}

export async function getMenu(db: Db, user: User, restaurantId: string) {
  const r = await getRestaurant(db, restaurantId);
  const km = distanceKm(await deliveryPoint(db, user.city), r);
  const rows = await db.select().from(dishes).where(eq(dishes.restaurantId, r.id));
  return {
    restaurant: restaurantView(r, km),
    dishes: rows.map((d) => {
      const reasons: string[] = dishViolations(user, d).map((v) => v.code);
      if (!r.isOpen) reasons.push("RESTAURANT_CLOSED");
      if (r.city !== user.city) reasons.push("OUT_OF_DELIVERY_AREA");
      return { ...dishView(d, travelMinutes(km)), can_order: reasons.length === 0, blocked_reasons: reasons };
    }).sort((a, b) => Number(b.can_order) - Number(a.can_order) || a.name.localeCompare(b.name)),
  };
}
