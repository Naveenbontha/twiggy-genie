import { changeCart, clearCart, viewCart } from "@twiggy/core";
import { inputs } from "@twiggy/mcp";
import { readBody, userRoute } from "@/lib/http";

export const GET = userRoute(async (_req, { db, user }) => viewCart(db, user));
export const POST = userRoute(async (req, { db, user }) => changeCart(db, user, await readBody(req, inputs.add_to_cart)));
export const DELETE = userRoute(async (_req, { db, user }) => clearCart(db, user));
