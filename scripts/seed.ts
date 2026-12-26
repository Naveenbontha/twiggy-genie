import { root } from "./env";
import { mkdirSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { datasetDish, datasetRestaurant, getDb, migrateDb, schema, seedCatalog, signup, signupInput } from "@twiggy/core";

const read = <T extends z.ZodType>(file: string, item: T) => z.array(item).parse(JSON.parse(readFileSync(`${root}data/${file}`, "utf8")));

/** Public demo accounts, listed in the README. */
const DEMO = [
  { email: "veg@twiggy.test", name: "Asha Rao", diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "14 12th Main, Indiranagar", budget: 500 },
  { email: "jain@twiggy.test", name: "Mehul Shah", diet: "jain", allergens: [], city: "Mumbai", address: "8 Hill Road, Bandra West", budget: 400 },
  { email: "nonveg@twiggy.test", name: "Zoya Khan", diet: "nonveg", allergens: ["shellfish"], city: "Hyderabad", address: "22 Road No. 3, Banjara Hills", budget: 700 },
];

async function main() {
  // Without this, a hosted build would seed a throwaway database and look successful.
  if (process.env.VERCEL && !process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Add it in the Vercel project's environment variables.");
  if (!process.env.DATABASE_URL) mkdirSync(process.env.PGLITE_DIR!, { recursive: true });
  const db = await getDb();
  await migrateDb(db, `${root}drizzle`, Boolean(process.env.DATABASE_URL));
  const catalog = { restaurants: read("restaurants.json", datasetRestaurant), dishes: read("dishes.json", datasetDish) };
  await seedCatalog(db, catalog);
  for (const account of DEMO) {
    const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, account.email));
    if (!existing) await signup(db, signupInput.parse({ ...account, password: "twiggy-demo" }));
  }
  console.log(`Seeded ${catalog.restaurants.length} restaurants, ${catalog.dishes.length} dishes and ${DEMO.length} demo accounts.`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
