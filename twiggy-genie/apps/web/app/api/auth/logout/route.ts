import { cookies } from "next/headers";
import { revokeToken } from "@twiggy/core";
import { publicRoute, requestToken, SESSION_COOKIE } from "@/lib/http";

export const POST = publicRoute(async (req, { db }) => {
  const token = await requestToken(req);
  if (token) await revokeToken(db, token);
  (await cookies()).delete(SESSION_COOKIE);
  return { ok: true };
});
