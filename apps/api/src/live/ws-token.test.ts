import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { stripQuery } from "../logging.js";
import { createFakeStt } from "../stt/fake.js";
import { createWsTokens } from "./ws-token.js";

const ORIGIN = "https://app.example.com";
const M1 = "00000000-0000-4000-8000-000000000001";
const M2 = "00000000-0000-4000-8000-000000000002";

describe("ws tickets", () => {
  it("are single use, short lived and tied to one meeting", () => {
    let t = 1_000_000;
    const tokens = createWsTokens({ ttlMs: 60_000, now: () => t });

    const a = tokens.issue("u1", M1);
    expect(a.expiresInS).toBe(60);
    expect(tokens.consume(a.token, M1)).toBe("u1");
    expect(tokens.consume(a.token, M1)).toBeNull(); // reused

    const b = tokens.issue("u1", M1);
    expect(tokens.consume(b.token, M2)).toBeNull(); // another meeting...
    expect(tokens.consume(b.token, M1)).toBeNull(); // ...and a wrong try burns it

    const c = tokens.issue("u1", M1);
    t += 60_001;
    expect(tokens.consume(c.token, M1)).toBeNull(); // expired
    expect(tokens.consume("nope", M1)).toBeNull();
  });

  it("are unguessable and distinct", () => {
    const tokens = createWsTokens();
    const set = new Set(Array.from({ length: 50 }, () => tokens.issue("u", M1).token));
    expect(set.size).toBe(50);
    expect([...set][0]!.length).toBeGreaterThanOrEqual(43);
  });
});

describe("logging", () => {
  it("drops the query string from logged URLs", () => {
    expect(stripQuery("/ws/meetings/abc?token=secret")).toBe("/ws/meetings/abc");
    expect(stripQuery("/health")).toBe("/health");
    expect(stripQuery(undefined)).toBe("");
  });
});

describe("live socket with a ticket (no cookie)", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let base: string;
  let alice: string;
  let eve: string;
  let clock = Date.now();

  const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
    `ignis_session=${res.cookies.find((c) => c.name === "ignis_session")!.value}`;
  const newMeeting = async (c = alice) =>
    (await app.inject({ method: "POST", url: "/meetings", headers: { cookie: c }, payload: { consent: true } })).json().meeting
      .id as string;
  const ticket = async (id: string, c = alice) => app.inject({ method: "POST", url: `/meetings/${id}/ws-token`, headers: { cookie: c } });

  /** Opens the socket the way the production page does: Origin header, ticket in the query, no cookie. */
  const open = (id: string, token: string | null, origin = ORIGIN) =>
    new Promise<{ ws: WebSocket; events: Array<{ type: string }> }>((resolve, reject) => {
      const ws = new WebSocket(`${base}/ws/meetings/${id}${token ? `?token=${token}` : ""}`, { headers: { origin } });
      const events: Array<{ type: string }> = [];
      ws.on("message", (d, bin) => !bin && events.push(JSON.parse(d.toString())));
      ws.on("open", () => resolve({ ws, events }));
      ws.on("unexpected-response", (_r, res) => reject(Object.assign(new Error("http"), { status: res.statusCode })));
      ws.on("error", () => {});
    });
  const until = async (cond: () => boolean) => {
    for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(cond()).toBe(true);
  };

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    app = await buildApp({
      db: handle.db,
      webOrigin: ORIGIN,
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: createFakeStt(),
      wsTokens: createWsTokens({ now: () => clock }),
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    base = `ws://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    alice = cookieOf(
      await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "alice@example.com", password: "longenough1" } }),
    );
    eve = cookieOf(
      await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "eve@example.com", password: "longenough1" } }),
    );
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("POST /meetings/:id/ws-token needs a session, your own live meeting, and is not cacheable", async () => {
    const id = await newMeeting();
    expect((await app.inject({ method: "POST", url: `/meetings/${id}/ws-token` })).statusCode).toBe(401);
    expect((await ticket(id, eve)).statusCode).toBe(404);
    expect((await ticket("not-a-uuid")).statusCode).toBe(404);

    const ok = await ticket(id);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ expiresInS: 60 });
    expect(ok.json().token).toEqual(expect.any(String));
    expect(ok.headers["cache-control"]).toBe("no-store");

    await app.inject({ method: "POST", url: `/meetings/${id}/end`, headers: { cookie: alice } });
    const ended = await ticket(id);
    expect(ended.statusCode).toBe(409);
    expect(ended.json()).toEqual({ error: "not_live" });
  });

  it("opens with a valid ticket, then refuses the same ticket again", async () => {
    const id = await newMeeting();
    const { token } = (await ticket(id)).json();
    const { ws, events } = await open(id, token);
    await until(() => events.some((e) => e.type === "ready"));
    ws.close();
    await expect(open(id, token)).rejects.toMatchObject({ status: 401 });
  });

  it("refuses an expired ticket, a ticket for another meeting, a made-up one and a wrong origin", async () => {
    const id = await newMeeting();
    const other = await newMeeting();

    const old = (await ticket(id)).json().token;
    clock += 61_000;
    await expect(open(id, old)).rejects.toMatchObject({ status: 401 });

    const forOther = (await ticket(other)).json().token;
    await expect(open(id, forOther)).rejects.toMatchObject({ status: 401 });

    await expect(open(id, "made-up")).rejects.toMatchObject({ status: 401 });
    await expect(open(id, "")).rejects.toMatchObject({ status: 401 }); // `?token=` empty: no cookie fallback

    const fresh = (await ticket(id)).json().token;
    await expect(open(id, fresh, "https://evil.example")).rejects.toMatchObject({ status: 403 });
  });

  it("a ticket belongs to the person who asked: it cannot open someone else's meeting", async () => {
    const id = await newMeeting(alice);
    const evesTicketForAlicesMeeting = await ticket(id, eve);
    expect(evesTicketForAlicesMeeting.statusCode).toBe(404);
  });
});

describe("ping/pong", () => {
  it("closes a socket whose client stops answering", async () => {
    const handle = await openDb({});
    await migrateUp(handle.db);
    const app = await buildApp({
      db: handle.db,
      webOrigin: ORIGIN,
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: createFakeStt(),
      pingMs: 100,
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const base = `ws://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "p@example.com", password: "longenough1" } });
    const cookie = `ignis_session=${signup.cookies.find((c) => c.name === "ignis_session")!.value}`;
    const id = (await app.inject({ method: "POST", url: "/meetings", headers: { cookie }, payload: { consent: true } })).json().meeting.id;

    // A client that never answers pings: `ws` answers automatically, so mute it at the socket level.
    const ws = new WebSocket(`${base}/ws/meetings/${id}`, { headers: { cookie, origin: ORIGIN }, autoPong: false });
    const opened = new Promise<void>((r) => ws.on("open", () => r()));
    const closed = new Promise<number>((r) => ws.on("close", (code) => r(code)));
    ws.on("error", () => {});
    await opened;
    expect(await Promise.race([closed, new Promise<string>((r) => setTimeout(() => r("still open"), 3000))])).not.toBe("still open");

    // A normal client keeps its socket across several ping periods.
    const live = new WebSocket(`${base}/ws/meetings/${id}`, { headers: { cookie, origin: ORIGIN } });
    live.on("error", () => {});
    await new Promise<void>((r) => live.on("open", () => r()));
    await new Promise((r) => setTimeout(r, 450));
    expect(live.readyState).toBe(WebSocket.OPEN);
    live.close();
    await app.close();
    await handle.close();
  }, 15000);
});
