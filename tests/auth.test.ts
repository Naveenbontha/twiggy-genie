import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login, revokeToken, schema, signup, signupInput, updateProfile, userFromToken, type Db } from "@twiggy/core";
import { makeUser, testDb } from "./fixtures";

let db: Db;
beforeAll(async () => { db = await testDb(); });
const account = (over = {}) => signupInput.parse({ email: "Asha@Example.com", password: "correct horse", name: "Asha", address: "12 Test Road", city: "bangalore", diet: "veg", allergens: ["Peanuts", "groundnut"], budget: 500, ...over });

describe("accounts", () => {
  it("signs up, normalises the profile, logs in and out", async () => {
    const { user } = await signup(db, account());
    expect(user).toMatchObject({ email: "asha@example.com", city: "Bengaluru", allergens: ["peanut"] });
    const { token } = await login(db, { email: "asha@example.com", password: "correct horse" });
    expect((await userFromToken(db, token))?.id).toBe(user.id);
    await revokeToken(db, token);
    expect(await userFromToken(db, token)).toBeNull();
  });
  it("stores neither passwords nor tokens in the clear", async () => {
    const { user, token } = await signup(db, account({ email: "b@example.com" }));
    const rows = await db.select().from(schema.tokens).where(eq(schema.tokens.userId, user.id));
    expect(JSON.stringify([user, rows])).not.toContain("correct horse");
    expect(JSON.stringify(rows)).not.toContain(token);
  });
  it("refuses duplicates, wrong passwords and unknown cities", async () => {
    await expect(signup(db, account())).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
    for (const email of ["asha@example.com", "nobody@example.com"]) await expect(login(db, { email, password: "x" })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(signup(db, account({ email: "c@example.com", city: "Paris" }))).rejects.toMatchObject({ code: "UNKNOWN_CITY" });
  });
  it("locks an account after repeated failures", async () => {
    await signup(db, account({ email: "d@example.com" }));
    for (let i = 0; i < 10; i++) await login(db, { email: "d@example.com", password: "x" }).catch(() => {});
    await expect(login(db, { email: "d@example.com", password: "correct horse" })).rejects.toMatchObject({ code: "ACCOUNT_LOCKED" });
  });
  it("gives every eval token its own user, and profile edits stay with their owner", async () => {
    const [a, b] = [await makeUser(db), await makeUser(db)];
    expect(a.user.id).not.toBe(b.user.id);
    await updateProfile(db, a.user.id, { diet: "jain" });
    expect((await userFromToken(db, b.token))?.diet).toBe("nonveg");
  });
});
