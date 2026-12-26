import { schema } from "@twiggy/core";
import { publicRoute } from "@/lib/http";

export const dynamic = "force-dynamic";
export const GET = publicRoute(async (_req, { db }) => ({ cities: (await db.select().from(schema.cities)).map((c) => c.name).sort() }));
