import { previewOrder } from "@twiggy/core";
import { userRoute } from "@/lib/http";

export const POST = userRoute(async (_req, { db, user }) => previewOrder(db, user));
