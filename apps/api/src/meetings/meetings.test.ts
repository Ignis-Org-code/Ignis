import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createFakeStt } from "../stt/fake.js";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { SAMPLE, seedSampleData } from "../db/seed.js";
import { hints, improvements, meetings, segments, summaries, translations } from "../db/schema.js";

describe("meetings routes", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ana: string; // cookie of the seeded user (has 3 sample meetings)
  let bob: string; // another user with no meetings

  const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
    `ignis_session=${res.cookies.find((c) => c.name === "ignis_session")!.value}`;
  const as = (cookie: string, method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    await seedSampleData(handle.db);
    app = await buildApp({
      db: handle.db,
      webOrigin: "http://localhost:5173",
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: createFakeStt({ msPerWord: 50 }),
    });
    ana = cookieOf(await app.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } }));
    bob = cookieOf(
      await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "bob@example.com", password: "longenough1" } }),
    );
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("requires a session on every route", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    for (const [method, url] of [
      ["GET", "/meetings"],
      ["POST", "/meetings"],
      ["GET", `/meetings/${id}`],
      ["POST", `/meetings/${id}/end`],
      ["DELETE", `/meetings/${id}`],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("POST /meetings needs consent: true and stores consent_at", async () => {
    for (const payload of [{}, { consent: false }, { consent: "true" }, { consent: 1 }]) {
      expect((await as(bob, "POST", "/meetings", payload)).statusCode, JSON.stringify(payload)).toBe(400);
    }
    const res = await as(bob, "POST", "/meetings", { consent: true, meetingLang: "pt" });
    expect(res.statusCode).toBe(201);
    const m = res.json().meeting;
    expect(m).toMatchObject({ status: "live", meetingLang: "pt" });
    expect(m.consentAt).toBeTruthy();
  });

  it("GET /meetings lists only the caller's meetings, newest first, with hint counts", async () => {
    const list = (await as(ana, "GET", "/meetings")).json().meetings;
    expect(list).toHaveLength(3);
    const dates = list.map((m: { startedAt: string }) => m.startedAt);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(list[0]).toMatchObject({ status: "ready", durationS: 1920, hintCount: 2 });
    expect(list.some((m: { status: string }) => m.status === "failed")).toBe(true);
    expect((await as(bob, "GET", "/meetings")).json().meetings.every((m: { status: string }) => m.status === "live")).toBe(true);
  });

  it("GET /meetings/:id returns the full detail without the model context", async () => {
    const [first] = (await as(ana, "GET", "/meetings")).json().meetings;
    const res = await as(ana, "GET", `/meetings/${first.id}`);
    expect(res.statusCode).toBe(200);
    const d = res.json();
    expect(d.segments.length).toBe(8);
    expect(d.segments[0].startMs).toBeLessThan(d.segments[1].startMs);
    expect(d.hints).toHaveLength(2);
    expect(d.hints[0]).not.toHaveProperty("contextSnapshot");
    expect(d.translations).toHaveLength(1);
    expect(d.summary.executiveSummary).toBeTruthy();
    expect(d.improvements.some((i: { dimension: string }) => i.dimension === "strength")).toBe(true);
  });

  it("another user's meeting is 404, as is a malformed id", async () => {
    const [first] = (await as(ana, "GET", "/meetings")).json().meetings;
    expect((await as(bob, "GET", `/meetings/${first.id}`)).statusCode).toBe(404);
    expect((await as(bob, "POST", `/meetings/${first.id}/end`)).statusCode).toBe(404);
    expect((await as(bob, "DELETE", `/meetings/${first.id}`)).statusCode).toBe(404);
    expect((await as(ana, "GET", "/meetings/not-a-uuid")).statusCode).toBe(404);
    expect((await as(ana, "GET", `/meetings/${first.id}`)).statusCode).toBe(200); // still there
  });

  it("POST /meetings/:id/end moves a live meeting to processing, once", async () => {
    const created = (await as(bob, "POST", "/meetings", { consent: true })).json().meeting;
    const res = await as(bob, "POST", `/meetings/${created.id}/end`);
    expect(res.statusCode).toBe(200);
    expect(res.json().meeting).toMatchObject({ status: "processing" });
    expect(res.json().meeting.endedAt).toBeTruthy();
    expect(res.json().meeting.durationS).toBeGreaterThanOrEqual(0);
    expect((await as(bob, "POST", `/meetings/${created.id}/end`)).statusCode).toBe(409);
  });

  it("DELETE removes the meeting and everything that hangs from it", async () => {
    const [first] = (await as(ana, "GET", "/meetings")).json().meetings;
    const id = first.id as string;
    const segIds = (await handle.db.select({ id: segments.id }).from(segments).where(eq(segments.meetingId, id))).map((s) => s.id);
    expect(segIds.length).toBeGreaterThan(0);

    expect((await as(ana, "DELETE", `/meetings/${id}`)).statusCode).toBe(204);

    for (const [name, t] of Object.entries({ segments, hints, translations, summaries, improvements })) {
      expect(await handle.db.select().from(t).where(eq(t.meetingId, id)), name).toHaveLength(0);
    }
    expect(await handle.db.select().from(segments).where(inArray(segments.id, segIds))).toHaveLength(0);
    expect(await handle.db.select().from(meetings).where(eq(meetings.id, id))).toHaveLength(0);
    expect((await as(ana, "DELETE", `/meetings/${id}`)).statusCode).toBe(404);
    expect((await as(ana, "GET", "/meetings")).json().meetings).toHaveLength(2);
  });
});
