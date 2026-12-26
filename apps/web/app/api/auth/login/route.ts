import { login, loginInput, publicProfile } from "@twiggy/core";
import { publicRoute, readBody, setSession } from "@/lib/http";

export const POST = publicRoute(async (req, { db }) => {
  const { user, token } = await login(db, await readBody(req, loginInput));
  await setSession(token);
  return { user: publicProfile(user) };
});
