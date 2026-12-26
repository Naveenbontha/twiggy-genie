import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Postgres when DATABASE_URL is set (Neon, Supabase, local). Otherwise PGlite, which is
 * real Postgres compiled to WASM, so development and tests need no database server.
 */
export async function createDb(opts: { url?: string; pgliteDir?: string } = {}): Promise<Db> {
  if (opts.url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    return drizzle(new Pool({ connectionString: opts.url, max: 5 }), { schema }) as unknown as Db;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  return drizzle(await PGlite.create(opts.pgliteDir), { schema }) as unknown as Db;
}

export async function migrateDb(db: Db, migrationsFolder: string, isPostgres: boolean) {
  const { migrate } = isPostgres
    ? await import("drizzle-orm/node-postgres/migrator")
    : await import("drizzle-orm/pglite/migrator");
  await migrate(db as never, { migrationsFolder });
}

// Kept on globalThis so Next's dev reloads and separate route bundles share one pool.
const holder = globalThis as unknown as { __twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!holder.__twiggyDb) {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.VERCEL) throw new Error("DATABASE_URL is required in production");
    holder.__twiggyDb = createDb({ url, pgliteDir: process.env.PGLITE_DIR });
    holder.__twiggyDb.catch(() => { holder.__twiggyDb = undefined; });
  }
  return holder.__twiggyDb;
}
