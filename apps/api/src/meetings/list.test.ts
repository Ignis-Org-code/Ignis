import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { hints, meetings, users } from "../db/schema.js";
import { createFakeStt } from "../stt/fake.js";
import { eq } from "drizzle-orm";

describe("GET /meetings: stutterCount, pagination, status filter", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cookie: string;
  let other: string;
  const get = (url: string, c = cookie) => app.inject({ method: "GET", url, headers: { cookie: c } });

  const signup = async (email: string) => {
    const res = await app.inject({ method: "POST", url: "/auth/signup", payload: { email, password: "longenough1" } });
    return `ignis_session=${res.cookies.find((c) => c.name === "ignis_session")!.value}`;
  };
  const userId = async (email: string) => (await handle.db.select().from(users).where(eq(users.email, email)))[0]!.id;

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    app = await buildApp({
      db: handle.db,
      webOrigin: "http://localhost:5173",
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: createFakeStt(),
    });
    cookie = await signup("lister@example.com");
    other = await signup("other@example.com");
    const uid = await userId("lister@example.com");
    const t0 = Date.parse("2026-01-01T10:00:00Z");
    // 25 meetings, one per minute; the last two share a timestamp to exercise the id tie-break.
    const rows = Array.from({ length: 25 }, (_, i) => ({
      userId: uid,
      title: `m${i}`,
      meetingLang: "en" as const,
      status: (i % 5 === 0 ? "processing" : i % 7 === 0 ? "live" : "ready") as "processing" | "live" | "ready",
      startedAt: new Date(i >= 23 ? t0 + 23 * 60_000 : t0 + i * 60_000),
      consentAt: new Date(t0),
    }));
    const inserted = await handle.db.insert(meetings).values(rows).returning();
    const m24 = inserted.find((m) => m.title === "m24")!;
    await handle.db.insert(hints).values([
      { meetingId: m24.id, triggerType: "auto", contextSnapshot: "", suggestionsJson: [], atMs: 1 },
      { meetingId: m24.id, triggerType: "auto", contextSnapshot: "", suggestionsJson: [], atMs: 2 },
      { meetingId: m24.id, triggerType: "manual", contextSnapshot: "", suggestionsJson: [], atMs: 3 },
    ]);
    // Someone else's meeting must never show up.
    await handle.db.insert(meetings).values({ userId: await userId("other@example.com"), meetingLang: "en", consentAt: new Date() });
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("counts every hint in hintCount and only auto ones in stutterCount", async () => {
    const list = (await get("/meetings?limit=100")).json().meetings as Array<{ title: string; hintCount: number; stutterCount: number }>;
    expect(list.find((m) => m.title === "m24")).toMatchObject({ hintCount: 3, stutterCount: 2 });
    expect(list.find((m) => m.title === "m1")).toMatchObject({ hintCount: 0, stutterCount: 0 });
  });

  it("pages newest first by cursor with no gaps or repeats, including equal timestamps", async () => {
    const seen: string[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const res = await get(`/meetings?limit=10${before ? `&before=${before}` : ""}`);
      expect(res.statusCode).toBe(200);
      const body = res.json() as { meetings: Array<{ id: string; title: string }>; nextCursor: string | null };
      expect(body.meetings.length).toBeLessThanOrEqual(10);
      seen.push(...body.meetings.map((m) => m.id));
      before = body.nextCursor;
      pages++;
    } while (before);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  it("orders by startedAt descending and defaults to 20 per page", async () => {
    const body = (await get("/meetings")).json() as { meetings: Array<{ startedAt: string }>; nextCursor: string | null };
    expect(body.meetings).toHaveLength(20);
    expect(body.nextCursor).not.toBeNull();
    const times = body.meetings.map((m) => Date.parse(m.startedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("has no cursor on the last page", async () => {
    const body = (await get("/meetings?limit=100")).json();
    expect(body.meetings).toHaveLength(25);
    expect(body.nextCursor).toBeNull();
  });

  it("filters by one or several statuses", async () => {
    const proc = (await get("/meetings?status=processing&limit=100")).json().meetings as Array<{ status: string }>;
    expect(proc.length).toBe(5);
    expect(proc.every((m) => m.status === "processing")).toBe(true);
    const both = (await get("/meetings?status=processing,live&limit=100")).json().meetings as Array<{ status: string }>;
    expect(both.every((m) => m.status === "processing" || m.status === "live")).toBe(true);
    expect(both.length).toBeGreaterThan(5);
  });

  it("filters and pages together", async () => {
    const first = (await get("/meetings?status=processing&limit=2")).json();
    expect(first.meetings).toHaveLength(2);
    const second = (await get(`/meetings?status=processing&limit=2&before=${first.nextCursor}`)).json();
    expect(second.meetings).toHaveLength(2);
    const ids = new Set([...first.meetings, ...second.meetings].map((m: { id: string }) => m.id));
    expect(ids.size).toBe(4);
  });

  it("rejects a bad limit, status or cursor with 400", async () => {
    for (const q of [
      "limit=0",
      "limit=101",
      "limit=abc",
      "status=done",
      "status=",
      "before=garbage",
      `before=${Buffer.from("x|y").toString("base64url")}`,
    ]) {
      expect((await get(`/meetings?${q}`)).statusCode, q).toBe(400);
    }
  });

  it("never mixes users", async () => {
    const mine = (await get("/meetings?limit=100")).json().meetings.length;
    const theirs = (await get("/meetings?limit=100", other)).json().meetings;
    expect(mine).toBe(25);
    expect(theirs).toHaveLength(1);
  });

  it("GET /meetings/:id includes metrics: null for now", async () => {
    const id = (await get("/meetings?limit=1")).json().meetings[0].id;
    const detail = (await get(`/meetings/${id}`)).json();
    expect(detail).toHaveProperty("metrics", null);
  });
});
