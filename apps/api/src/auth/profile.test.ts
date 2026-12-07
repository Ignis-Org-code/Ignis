import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { createFakeStt } from "../stt/fake.js";

describe("profile: GET/PATCH /auth/me and language defaults", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cookie: string;
  const patch = (payload: unknown) => app.inject({ method: "PATCH", url: "/auth/me", headers: { cookie }, payload: payload as object });

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    app = await buildApp({
      db: handle.db,
      webOrigin: "http://localhost:5173",
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: createFakeStt(),
    });
    const res = await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "p@example.com", password: "longenough1" } });
    cookie = `ignis_session=${res.cookies.find((c) => c.name === "ignis_session")!.value}`;
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("returns the languages with the user (defaults pt -> en)", async () => {
    const res = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    expect(res.json().user).toMatchObject({ nativeLang: "pt", targetLang: "en" });
  });

  it("requires a session", async () => {
    expect((await app.inject({ method: "PATCH", url: "/auth/me", payload: { name: "x" } })).statusCode).toBe(401);
  });

  it("updates only the fields sent", async () => {
    const res = await patch({ name: "  Paula ", targetLang: "pt", nativeLang: "en" });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ name: "Paula", nativeLang: "en", targetLang: "pt" });
    const res2 = await patch({ name: null });
    expect(res2.json().user).toMatchObject({ name: null, nativeLang: "en", targetLang: "pt" });
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    expect(me.json().user).toMatchObject({ name: null, nativeLang: "en", targetLang: "pt" });
  });

  it("answers 400 to invalid values, unknown fields and an empty body", async () => {
    for (const body of [{ nativeLang: "fr" }, { targetLang: 1 }, { name: "" }, { isAdmin: true }, {}, { email: "x@y.com" }]) {
      expect((await patch(body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    expect(me.json().user.isAdmin).toBe(true); // unchanged from signup; the rejected isAdmin write did nothing
    expect(me.json().user.email).toBe("p@example.com");
  });

  it("POST /meetings uses targetLang when the body has no meetingLang", async () => {
    // targetLang is "pt" from the update above
    const a = await app.inject({ method: "POST", url: "/meetings", headers: { cookie }, payload: { consent: true } });
    expect(a.json().meeting.meetingLang).toBe("pt");
    const b = await app.inject({ method: "POST", url: "/meetings", headers: { cookie }, payload: { consent: true, meetingLang: "en" } });
    expect(b.json().meeting.meetingLang).toBe("en");
  });
});
