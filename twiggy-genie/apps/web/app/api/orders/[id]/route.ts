import { trackOrder } from "@twiggy/core";
import { userRoute } from "@/lib/http";

export const GET = userRoute<{ id: string }>(async (_req, { db, user, params }) => trackOrder(db, user, params.id));
