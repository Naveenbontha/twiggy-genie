import { listOrders, placeOrder } from "@twiggy/core";
import { inputs } from "@twiggy/mcp";
import { readBody, userRoute } from "@/lib/http";

export const GET = userRoute(async (_req, { db, user }) => ({ orders: await listOrders(db, user) }));
export const POST = userRoute(async (req, { db, user }) =>
  Response.json(await placeOrder(db, user, await readBody(req, inputs.place_order)), { status: 201 }));
