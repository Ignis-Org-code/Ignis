import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { count, eq, sql } from "drizzle-orm";
import { openDb, type Db, type DbHandle } from "./client.js";
import { migrateDown, migrateUp, migrationStatus, readMigrations, statements } from "./migrate.js";
import { SAMPLE, seedSampleData } from "./seed.js";
import * as t from "./schema.js";

const TABLES = [
  "companies",
  "error_stats",
  "exercises",
  "hints",
  "improvements",
  "meetings",
  "segments",
  "summaries",
  "translations",
  "users",
  "words",
];

async function q<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const res = (await db.execute(query)) as unknown as { rows: T[] };
  return res.rows;
}

const tablesIn = async (db: Db) =>
  (
    await q<{ table_name: string }>(
      db,
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'schema_migrations' ORDER BY table_name`,
    )
  ).map((r) => r.table_name);

const enumsIn = async (db: Db) =>
  (await q<{ typname: string }>(db, sql`SELECT typname FROM pg_type WHERE typtype = 'e' ORDER BY typname`)).map((r) => r.typname);

describe("migrations", () => {
  let handle: DbHandle;
  beforeAll(async () => {
    handle = await openDb({});
  });
  afterAll(() => handle.close());

  it("every migration has a down file", () => {
    for (const m of readMigrations()) expect(m.down, `${m.tag}.down.sql`).not.toBeNull();
  });

  it("migrate up creates every table on a clean database", async () => {
    expect(await migrateUp(handle.db)).toEqual(readMigrations().map((m) => m.tag));
    expect(await tablesIn(handle.db)).toEqual(TABLES);
  });

  it("is a no-op when run again", async () => {
    expect(await migrateUp(handle.db)).toEqual([]);
    expect((await migrationStatus(handle.db)).every((m) => m.applied)).toBe(true);
  });

  it("indexes every meeting_id and user_id foreign key", async () => {
    const idx = await q<{ tablename: string; indexdef: string }>(
      handle.db,
      sql`SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const firstColumnIndexed = (table: string, column: string) =>
      idx.some((i) => i.tablename === table && new RegExp(`\\(${column}[,)]`).test(i.indexdef.replaceAll('"', "")));

    for (const table of ["segments", "hints", "translations", "summaries", "improvements"]) {
      expect(firstColumnIndexed(table, "meeting_id"), `${table}.meeting_id`).toBe(true);
    }
    for (const table of ["meetings", "exercises", "error_stats", "words"]) {
      expect(firstColumnIndexed(table, "user_id"), `${table}.user_id`).toBe(true);
    }
  });

  it("migrate down removes every table and type, and up works again", async () => {
    expect(await migrateDown(handle.db, readMigrations().length)).toEqual(
      readMigrations()
        .map((m) => m.tag)
        .reverse(),
    );
    expect(await tablesIn(handle.db)).toEqual([]);
    expect(await enumsIn(handle.db)).toEqual([]);

    await migrateUp(handle.db);
    expect(await tablesIn(handle.db)).toEqual(TABLES);
  });
});

describe("statements", () => {
  it("splits on breakpoints and drops comment-only chunks", () => {
    expect(
      statements("-- header\nDROP TABLE a;--> statement-breakpoint\n-- only a comment\n--> statement-breakpoint\nDROP TABLE b;"),
    ).toEqual(["-- header\nDROP TABLE a;", "DROP TABLE b;"]);
  });
});

describe("seed and constraints", () => {
  let handle: DbHandle;
  let db: Db;
  beforeAll(async () => {
    handle = await openDb({});
    db = handle.db;
    await migrateUp(db);
  });
  afterAll(() => handle.close());

  it("inserts the sample data once", async () => {
    expect(await seedSampleData(db)).toBe(true);
    expect(await seedSampleData(db)).toBe(false);

    const [user] = await db.select().from(t.users).where(eq(t.users.email, SAMPLE.email));
    expect(user?.isAdmin).toBe(true);

    const meetings = await db.select().from(t.meetings).where(eq(t.meetings.userId, user!.id));
    expect(meetings.map((m) => m.status).sort()).toEqual(["failed", "ready", "ready"]);
    expect(await db.$count(t.words)).toBe(11);
    expect(await db.$count(t.errorStats)).toBe(10);
    expect(await db.$count(t.summaries)).toBe(2);
  });

  it("deleting a meeting removes its transcript, hints, translations, summary and improvements", async () => {
    const [withTranslation] = await db.selectDistinct({ id: t.translations.meetingId }).from(t.translations);
    const meetingId = withTranslation!.id;
    const children = [t.segments, t.hints, t.translations, t.summaries, t.improvements] as const;
    for (const table of children) expect(await db.$count(table, eq(table.meetingId, meetingId))).toBeGreaterThan(0);

    await db.delete(t.meetings).where(eq(t.meetings.id, meetingId));

    for (const table of children) expect(await db.$count(table, eq(table.meetingId, meetingId))).toBe(0);
    // Other meetings are untouched.
    const [{ n }] = (await db.select({ n: count() }).from(t.meetings)) as [{ n: number }];
    expect(n).toBe(2);
  });

  it("rejects uppercase emails and out-of-range values", async () => {
    const [company] = await db.select().from(t.companies);
    await expect(db.insert(t.users).values({ companyId: company!.id, email: "Bob@Acme.com" })).rejects.toThrow();

    const [user] = await db.select().from(t.users);
    await expect(db.insert(t.words).values({ userId: user!.id, word: "x", native: "x", stage: 5 })).rejects.toThrow();
  });

  it("requires consent to create a meeting", async () => {
    const [user] = await db.select().from(t.users);
    // @ts-expect-error consentAt is required by the type as well
    await expect(db.insert(t.meetings).values({ userId: user!.id })).rejects.toThrow();
  });
});
