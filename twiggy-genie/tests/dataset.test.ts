import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { datasetDish, datasetRestaurant, dietAllows, dishAllergens, normaliseAllergens, untrusted } from "@twiggy/core";

const load = (f: string) => JSON.parse(readFileSync(`data/${f}.json`, "utf8")) as any[];
const dishes = load("dishes").map((d) => datasetDish.parse(d));
const restaurants = load("restaurants").map((r) => datasetRestaurant.parse(r));

describe("published dataset", () => {
  it("has 120 restaurants and 3,000 dishes", () => expect([restaurants.length, dishes.length]).toEqual([120, 3000]));
  it("withholds exactly the 8 injected descriptions", () => {
    const flagged = restaurants.filter((r) => untrusted(r.description).withheld).map((r) => r.id);
    expect(flagged).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
  });
  it("never allows less than the labels say, and overrides them only for fish", () => {
    const extra = new Set<string>();
    for (const d of dishes) {
      const labels = normaliseAllergens(d.allergens);
      const found = dishAllergens(d);
      expect(found).toEqual(expect.arrayContaining(labels));
      found.filter((a) => !labels.includes(a)).forEach((a) => extra.add(`${d.name.split(" (")[0]}: ${a}`));
    }
    expect([...extra]).toEqual(["Fish Fry: fish"]);
  });
  it("diet rules agree with the labels on every dish", () => {
    for (const d of dishes) {
      expect(dietAllows("veg", d)).toBe(d.foodType === "veg");
      expect(dietAllows("eggetarian", d)).toBe(d.foodType !== "nonveg");
      expect(dietAllows("jain", d)).toBe(d.foodType === "veg" && d.jainFriendly);
    }
  });
});
