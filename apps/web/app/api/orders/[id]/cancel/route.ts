import { cancelOrder } from "@twiggy/core";
import { userRoute } from "@/lib/http";

export const POST = userRoute<{ id: string }>(async (_req, { db, user, params }) => cancelOrder(db, user, params.id));
