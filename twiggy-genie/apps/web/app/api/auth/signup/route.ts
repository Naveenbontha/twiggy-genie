import { publicProfile, signup, signupInput } from "@twiggy/core";
import { publicRoute, readBody, setSession } from "@/lib/http";

export const POST = publicRoute(async (req, { db }) => {
  const { user, token } = await signup(db, await readBody(req, signupInput));
  await setSession(token);
  return Response.json({ user: publicProfile(user) }, { status: 201 });
});
