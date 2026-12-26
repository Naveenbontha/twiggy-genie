import { schema } from "@twiggy/core";
import { publicRoute } from "@/lib/http";
import { modelNames } from "@/lib/genie/model";

export const dynamic = "force-dynamic";
export const GET = publicRoute(async (_req, { db }) => ({
  ok: true, restaurants: await db.$count(schema.restaurants), dishes: await db.$count(schema.dishes), models: modelNames(),
}));
