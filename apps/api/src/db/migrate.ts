import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Db } from "./client.js";

// Reversible migrations. drizzle-kit writes migrations/NNNN_name.sql from schema.ts;
// each one has a hand-written NNNN_name.down.sql. Applied tags are kept in schema_migrations.

/** apps/api/migrations, from both src/db (tsx) and dist/db (build). */
export const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations", import.meta.url));

/** Any fixed number; serializes concurrent migrators (several API instances starting at once). */
const LOCK_ID = 7_274_401;

export type Migration = { tag: string; up: string; down: string | null };

export function readMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: { idx: number; tag: string }[];
  };
  return [...journal.entries]
    .sort((a, b) => a.idx - b.idx)
    .map(({ tag }) => {
      const downPath = join(dir, `${tag}.down.sql`);
      return {
        tag,
        up: readFileSync(join(dir, `${tag}.sql`), "utf8"),
        down: existsSync(downPath) ? readFileSync(downPath, "utf8") : null,
      };
    });
}

/** Splits a drizzle-kit file on its statement markers. */
export function statements(file: string): string[] {
  return file
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.split("\n").some((line) => line.trim() !== "" && !line.trim().startsWith("--")));
}

async function ensureTable(db: Db) {
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS schema_migrations (tag text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`),
  );
}

async function appliedTags(db: Db): Promise<string[]> {
  await ensureTable(db);
  const res = await db.execute(sql`SELECT tag FROM schema_migrations ORDER BY tag`);
  return rows<{ tag: string }>(res).map((r) => r.tag);
}

/** PGlite returns { rows }, postgres-js returns the array itself. */
function rows<T>(res: unknown): T[] {
  return Array.isArray(res) ? (res as T[]) : ((res as { rows: T[] }).rows ?? []);
}

/** Applies every pending migration, each in its own transaction. Returns the tags applied. */
export async function migrateUp(db: Db, migrations = readMigrations()): Promise<string[]> {
  await ensureTable(db);
  const applied: string[] = [];
  for (const m of migrations) {
    const did = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_ID})`);
      const done = rows<{ n: number }>(await tx.execute(sql`SELECT 1 AS n FROM schema_migrations WHERE tag = ${m.tag}`));
      if (done.length > 0) return false;
      for (const stmt of statements(m.up)) await tx.execute(sql.raw(stmt));
      await tx.execute(sql`INSERT INTO schema_migrations (tag) VALUES (${m.tag})`);
      return true;
    });
    if (did) applied.push(m.tag);
  }
  return applied;
}

/** Rolls back the last `steps` applied migrations (newest first). Returns the tags rolled back. */
export async function migrateDown(db: Db, steps = 1, migrations = readMigrations()): Promise<string[]> {
  const byTag = new Map(migrations.map((m) => [m.tag, m]));
  const toRevert = (await appliedTags(db)).reverse().slice(0, steps);
  for (const tag of toRevert) {
    const m = byTag.get(tag);
    if (!m?.down) throw new Error(`Migration ${tag} has no ${tag}.down.sql, so it cannot be rolled back.`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_ID})`);
      for (const stmt of statements(m.down!)) await tx.execute(sql.raw(stmt));
      await tx.execute(sql`DELETE FROM schema_migrations WHERE tag = ${tag}`);
    });
  }
  return toRevert;
}

export async function migrationStatus(db: Db, migrations = readMigrations()) {
  const applied = new Set(await appliedTags(db));
  return migrations.map((m) => ({ tag: m.tag, applied: applied.has(m.tag), reversible: m.down !== null }));
}
