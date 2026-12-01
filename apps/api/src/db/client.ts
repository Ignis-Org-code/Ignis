import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.js";

/** Same API for PGlite (local) and Postgres (Supabase). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type DbHandle = {
  db: Db;
  kind: "pglite" | "postgres";
  close: () => Promise<void>;
};

export type DbOptions =
  /** Postgres connection string (Supabase). */
  | { url: string }
  /** Local PGlite. `dataDir` omitted = in memory (tests). */
  | { dataDir?: string };

export async function openDb(opts: DbOptions): Promise<DbHandle> {
  if ("url" in opts) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    // prepare: false keeps it compatible with Supabase's transaction pooler (port 6543).
    const client = postgres(opts.url, { prepare: false, max: 10, onnotice: () => {} });
    return { db: drizzle({ client, schema }), kind: "postgres", close: once(() => client.end()) };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  let dataDir: string | undefined;
  if (opts.dataDir) {
    dataDir = resolve(opts.dataDir);
    mkdirSync(dataDir, { recursive: true });
  }
  const client = new PGlite(dataDir);
  await client.waitReady;
  return { db: drizzle({ client, schema }), kind: "pglite", close: once(() => client.close()) };
}

/** Closing twice (shutdown signal + server onClose hook) must not throw. */
function once(fn: () => Promise<void>): () => Promise<void> {
  let closing: Promise<void> | undefined;
  return () => (closing ??= fn());
}

/** Database from the validated config: Supabase/Postgres when DATABASE_URL is set, else PGlite in DATA_DIR. */
export function openDbFromConfig(config: { DATABASE_URL?: string; DATA_DIR: string }): Promise<DbHandle> {
  return config.DATABASE_URL ? openDb({ url: config.DATABASE_URL }) : openDb({ dataDir: resolve(config.DATA_DIR, "pglite") });
}
