import { profileInput, publicProfile, updateProfile, usuals } from "@twiggy/core";
import { readBody, userRoute } from "@/lib/http";

export const GET = userRoute(async (_req, { db, user }) => ({ user: publicProfile(user), usuals: await usuals(db, user) }));
export const PATCH = userRoute(async (req, { db, user }) => ({ user: publicProfile(await updateProfile(db, user.id, await readBody(req, profileInput))) }));
