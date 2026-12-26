import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db";
import { AppError } from "./errors";
import { normaliseAllergens } from "./guardrails";
import { carts, cities, tokens, users, type User } from "./schema";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export const newId = (prefix: string, bytes = 12) => `${prefix}_${randomBytes(bytes).toString("base64url")}`;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export const profileFields = {
  diet: z.enum(["veg", "nonveg", "jain", "eggetarian"]),
  allergens: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  city: z.string().trim().min(1).max(60),
  budget: z.number().positive().max(100_000).transform(Math.round),
};
export const evalTokenInput = z.object({
  ...profileFields,
  budget: profileFields.budget.default(500),
  city: profileFields.city.default("Bengaluru"),
});
export const signupInput = z.object({
  ...profileFields,
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(8, "Use at least 8 characters").max(200),
  name: z.string().trim().max(80).default(""),
  address: z.string().trim().min(3).max(300),
});
export const loginInput = z.object({ email: z.string().max(200).transform((e) => e.trim().toLowerCase()), password: z.string().max(200) });
export const profileInput = signupInput.omit({ email: true, password: true }).partial();

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru", bombay: "mumbai", "new delhi": "delhi", madras: "chennai", calcutta: "kolkata", gurgaon: "gurugram", poona: "pune",
};

export async function resolveCity(db: Db, raw: string): Promise<string> {
  const wanted = raw.trim().toLowerCase();
  const all = (await db.select().from(cities)).map((c) => c.name);
  const hit = all.find((c) => c.toLowerCase() === wanted)
    ?? all.find((c) => c.toLowerCase() === CITY_ALIASES[wanted] || CITY_ALIASES[c.toLowerCase()] === wanted);
  if (!hit) throw new AppError("UNKNOWN_CITY", `Twiggy does not deliver in "${raw.slice(0, 60)}".`, { cities: all.sort() });
  return hit;
}

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 32)).toString("hex")}`;
}
async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":") as [string, string];
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}
const DUMMY_HASH = `${"00".repeat(16)}:${"00".repeat(32)}`;

const TOKEN_DAYS = { session: 30, mcp: 90, eval: 60 } as const;

export async function issueToken(db: Db, userId: string, kind: keyof typeof TOKEN_DAYS): Promise<string> {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  await db.insert(tokens).values({ tokenHash: sha256(token), userId, kind, expiresAt: new Date(Date.now() + TOKEN_DAYS[kind] * 86_400_000) });
  return token;
}

export async function userFromToken(db: Db, token: string | null | undefined): Promise<User | null> {
  if (!token) return null;
  const rows = await db.select({ user: users }).from(tokens).innerJoin(users, eq(users.id, tokens.userId))
    .where(and(eq(tokens.tokenHash, sha256(token)), gt(tokens.expiresAt, new Date())));
  return rows[0]?.user ?? null;
}

export const revokeToken = (db: Db, token: string) => db.delete(tokens).where(eq(tokens.tokenHash, sha256(token)));

async function insertUser(db: Db, values: Omit<typeof users.$inferInsert, "id">): Promise<User> {
  return db.transaction(async (tx) => {
    const [user] = await tx.insert(users).values({ id: newId("usr"), ...values }).returning();
    await tx.insert(carts).values({ userId: user!.id });
    return user!;
  });
}

export async function createEvalUser(db: Db, input: z.output<typeof evalTokenInput>) {
  const city = await resolveCity(db, input.city);
  const user = await insertUser(db, {
    name: "Eval user", city, address: `Test address, ${city}`, diet: input.diet,
    allergens: normaliseAllergens(input.allergens), budget: input.budget,
  });
  return { token: await issueToken(db, user.id, "eval") };
}

export async function signup(db: Db, input: z.output<typeof signupInput>) {
  const city = await resolveCity(db, input.city);
  const passwordHash = await hashPassword(input.password);
  if ((await db.select({ id: users.id }).from(users).where(eq(users.email, input.email))).length)
    throw new AppError("EMAIL_TAKEN", "An account with this email already exists.");
  const { password: _, ...profile } = input;
  const user = await insertUser(db, { ...profile, city, passwordHash, allergens: normaliseAllergens(input.allergens) });
  return { user, token: await issueToken(db, user.id, "session") };
}

export async function login(db: Db, input: z.output<typeof loginInput>) {
  const [user] = await db.select().from(users).where(eq(users.email, input.email));
  if (user?.lockedUntil && user.lockedUntil > new Date())
    throw new AppError("ACCOUNT_LOCKED", "Too many failed attempts. Try again in a few minutes.");
  // Hash even for unknown emails so response time does not reveal which exist.
  const ok = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    if (user) await db.update(users).set({
      failedLogins: sql`${users.failedLogins} + 1`,
      lockedUntil: sql`case when ${users.failedLogins} + 1 >= 10 then now() + interval '5 minutes' else null end`,
    }).where(eq(users.id, user.id));
    throw new AppError("INVALID_CREDENTIALS", "Email or password is incorrect.");
  }
  if (user.failedLogins) await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id));
  return { user, token: await issueToken(db, user.id, "session") };
}

export async function updateProfile(db: Db, userId: string, input: z.output<typeof profileInput>): Promise<User> {
  const patch: Partial<typeof users.$inferInsert> = { ...input };
  if (input.city) patch.city = await resolveCity(db, input.city);
  if (input.allergens) patch.allergens = normaliseAllergens(input.allergens);
  const [user] = await db.update(users).set(patch).where(eq(users.id, userId)).returning();
  return user!;
}

export const publicProfile = (u: User) => ({
  name: u.name, email: u.email, address: u.address, city: u.city, diet: u.diet, allergens: u.allergens, budget: u.budget,
});
