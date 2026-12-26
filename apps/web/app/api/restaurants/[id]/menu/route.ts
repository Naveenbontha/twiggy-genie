import { getMenu } from "@twiggy/core";
import { userRoute } from "@/lib/http";

export const GET = userRoute<{ id: string }>(async (_req, { db, user, params }) => getMenu(db, user, params.id));
