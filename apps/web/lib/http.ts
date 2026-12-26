import { cookies } from "next/headers";
import { z } from "zod";
import { AppError, getDb, userFromToken, type Db, type User } from "@twiggy/core";
import { bearer } from "@twiggy/mcp";

export const SESSION_COOKIE = "twiggy_session";

export async function setSession(token: string) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 30 * 86_400 });
}
export const requestToken = async (req: Request) => bearer(req) ?? (await cookies()).get(SESSION_COOKIE)?.value ?? null;

export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.output<T>> {
  let json: unknown;
  try { json = await req.json(); } catch { throw new AppError("VALIDATION_ERROR", "The request body must be JSON."); }
  return parse(schema, json);
}
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new AppError("VALIDATION_ERROR", z.prettifyError(r.error), { fields: r.error.issues.map((i) => i.path.join(".")) });
  return r.data;
}

type Ctx<P> = { params: Promise<P> };
type Handler<P, C> = (req: Request, ctx: C & { db: Db; params: P }) => Promise<unknown>;

function respond(error: unknown) {
  if (error instanceof AppError) return Response.json(error.toJSON(), { status: error.httpStatus });
  console.error(error);
  return Response.json({ error: { code: "INTERNAL", message: "Something went wrong.", details: {} } }, { status: 500 });
}

export const publicRoute = <P = object>(handler: Handler<P, object>) => async (req: Request, ctx: Ctx<P>) => {
  try {
    const out = await handler(req, { db: await getDb(), params: await ctx.params });
    return out instanceof Response ? out : Response.json(out);
  } catch (e) { return respond(e); }
};

/** Resolves the caller from the token alone, so no route ever takes a user id as input. */
export const userRoute = <P = object>(handler: Handler<P, { user: User }>) => publicRoute<P>(async (req, ctx) => {
  const user = await userFromToken(ctx.db, await requestToken(req));
  if (!user) throw new AppError("UNAUTHORIZED", "Please log in.");
  return handler(req, { ...ctx, user });
});
