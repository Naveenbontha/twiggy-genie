import { z } from "zod";
import { searchRestaurants } from "@twiggy/core";
import { inputs } from "@twiggy/mcp";
import { parse, userRoute } from "@/lib/http";

const TEXT = ["query", "cuisine", "diet"];

/** Same filters as the search_restaurants tool, as query parameters. */
export const GET = userRoute(async (req, { db, user }) => {
  const raw = [...new URL(req.url).searchParams].map(([k, v]) =>
    [k, TEXT.includes(k) ? v : v === "true" ? true : v === "false" ? false : v.trim() === "" ? undefined : Number(v)]);
  return searchRestaurants(db, user, parse(inputs.search_restaurants as z.ZodType<Parameters<typeof searchRestaurants>[2]>, Object.fromEntries(raw)));
});
