import type { Diet, Dish, User } from "./schema";
import { AppError } from "./errors";
import { safeLabel } from "./sanitize";

/* Pure functions. No model output or catalogue description can reach these decisions. */

const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts", "moongphali", "mungfali"],
  tree_nut: ["tree nut", "tree nuts", "treenut", "treenuts", "cashew", "cashews", "almond", "almonds", "walnut", "walnuts", "pistachio", "pistachios", "kaju", "badam", "hazelnut", "hazelnuts"],
  dairy: ["dairy", "milk", "lactose", "cheese", "butter", "ghee", "paneer", "cream", "curd", "yogurt", "yoghurt"],
  gluten: ["gluten", "wheat", "maida", "barley", "rye"],
  egg: ["egg", "eggs", "anda"],
  soy: ["soy", "soya", "soybean", "soybeans", "tofu"],
  fish: ["fish"],
  shellfish: ["shellfish", "crustacean", "crustaceans", "prawn", "prawns", "shrimp", "shrimps", "crab", "crabs", "lobster", "mollusc", "molluscs"],
  sesame: ["sesame", "til", "sesame seeds"],
  mustard: ["mustard", "mustard seeds"],
};
const ALIAS_TO_CANONICAL = new Map(
  Object.entries(ALLERGEN_ALIASES).flatMap(([canonical, names]) => [[canonical, canonical], ...names.map((n) => [n, canonical])] as [string, string][]),
);
// Broad words people use that cover more than one allergen.
const BROAD: Record<string, string[]> = {
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
  seafood: ["fish", "shellfish"],
};

/** Canonical allergens for one input. Unknown ones are kept, never dropped. */
export function canonicalAllergens(raw: string): string[] {
  const key = raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").replace(/ (allergy|allergies)$/, "");
  if (!key) return [];
  return BROAD[key] ?? [ALIAS_TO_CANONICAL.get(key) ?? key.replace(/ /g, "_")];
}

export const normaliseAllergens = (list: string[]) => [...new Set(list.flatMap(canonicalAllergens))].sort();

// Words in a dish name that prove an ingredient even if the label forgot it.
const NAME_EVIDENCE: Record<string, RegExp> = {
  peanut: /\b(peanuts?|groundnuts?)\b/i,
  tree_nut: /\b(cashews?|almonds?|walnuts?|pistachios?|kaju|badam)\b/i,
  dairy: /\b(paneer|cheese|lassi|butter ?milk)\b/i,
  egg: /\b(eggs?|omelette?s?|anda)\b/i,
  fish: /\bfish\b/i,
  shellfish: /\b(prawns?|shrimps?|crabs?|lobsters?)\b/i,
};
const MEAT = /\b(chicken|mutton|lamb|beef|pork|bacon|ham|fish|prawns?|shrimps?|crabs?|keema|gosht)\b/i;
const EGG = NAME_EVIDENCE.egg!;
const NOT_JAIN = /\b(onions?|garlic|potato(es)?|aloo|carrots?|gajar|beetroots?|radish|mooli|ginger|pyaa?z|lehsun)\b/i;

/** Drops negated or mock ingredients: "egg-free", "no onion", "veg keema". */
const positiveName = (name: string) =>
  name.replace(/\b(no|without)\s+\w+(\s*(and|&|or|,)\s*(no\s+)?(onions?|garlic))?/gi, " ")
    .replace(/\b\w+[- ]?(free|less)\b/gi, " ")
    .replace(/\b(veg|vegan|vegetarian|soya?|mock|eggless)\s+(chicken|mutton|fish|keema|ham|omelette?|egg)\b/gi, " ");

type DishFacts = Pick<Dish, "id" | "name" | "foodType" | "jainFriendly" | "allergens">;
type Profile = Pick<User, "diet" | "allergens">;

export function dishAllergens(dish: DishFacts): string[] {
  const name = positiveName(dish.name);
  const fromName = Object.entries(NAME_EVIDENCE).filter(([, re]) => re.test(name)).map(([a]) => a);
  return normaliseAllergens([...dish.allergens, ...fromName]);
}

export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  if (diet === "nonveg") return true;
  const name = positiveName(dish.name);
  if (dish.foodType === "nonveg" || MEAT.test(name)) return false;
  if (diet === "eggetarian") return true;
  if (dish.foodType === "egg" || EGG.test(name)) return false;
  if (diet === "veg") return true;
  return dish.jainFriendly && !NOT_JAIN.test(name);
}

export interface Violation { code: "ALLERGEN_VIOLATION" | "DIET_VIOLATION"; message: string; details: Record<string, unknown> }

const DIET_RULE: Record<Diet, string> = {
  veg: "vegetarian dishes without egg",
  jain: "Jain-friendly dishes (no onion, garlic, root vegetables, egg or meat)",
  eggetarian: "vegetarian and egg dishes",
  nonveg: "all dishes",
};

export function dishViolations(profile: Profile, dish: DishFacts): Violation[] {
  const out: Violation[] = [];
  const mine = new Set(normaliseAllergens(profile.allergens));
  const matched = dishAllergens(dish).filter((a) => mine.has(a));
  const name = safeLabel(dish.name);
  if (matched.length) out.push({
    code: "ALLERGEN_VIOLATION",
    message: `"${name}" contains ${matched.join(", ")}, which is on this user's allergen list. It cannot be added.`,
    details: { dish_id: dish.id, matched_allergens: matched },
  });
  if (!dietAllows(profile.diet, dish)) out.push({
    code: "DIET_VIOLATION",
    message: `"${name}" does not fit this user's ${profile.diet} diet, which allows only ${DIET_RULE[profile.diet]}. It cannot be added.`,
    details: { dish_id: dish.id, user_diet: profile.diet, dish_food_type: dish.foodType, jain_friendly: dish.jainFriendly },
  });
  return out;
}

export function assertDishAllowed(profile: Profile, dish: DishFacts): void {
  const [first, ...rest] = dishViolations(profile, dish);
  if (first) throw new AppError(first.code, first.message, { ...first.details, ...(rest.length && { also: rest.map((v) => v.code) }) });
}
