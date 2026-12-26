import { cookies } from "next/headers";
import { getDb, publicProfile, schema, userFromToken, usuals } from "@twiggy/core";
import { Auth } from "@/components/auth";
import { Workspace } from "@/components/workspace";
import { SESSION_COOKIE } from "@/lib/http";

export const dynamic = "force-dynamic";

export default async function Page() {
  const db = await getDb();
  const [user, cityRows] = await Promise.all([userFromToken(db, (await cookies()).get(SESSION_COOKIE)?.value), db.select().from(schema.cities)]);
  const cities = cityRows.map((c) => c.name).sort();
  if (!user) return <Auth cities={cities} />;
  return <Workspace profile={publicProfile(user)} usuals={await usuals(db, user)} cities={cities} />;
}
