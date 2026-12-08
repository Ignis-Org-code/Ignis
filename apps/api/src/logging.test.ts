import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { openDb, type DbHandle } from "./db/client.js";
import { migrateUp } from "./db/migrate.js";
import { createFakeStt } from "./stt/fake.js";
import { buildLogger } from "./logging.js";

type Line = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("logging standard", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const lines: Line[] = [];
  const stream = { write: (m: string) => void lines.push(JSON.parse(m)) };
  const events = (name: string) => lines.filter((l) => l.event === name);

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    app = await buildApp(
      { db: handle.db, webOrigin: "http://localhost:5173", stt: createFakeStt(), auth: { sessionSecret: "s".repeat(32), secureCookies: false } },
      { logger: buildLogger({ level: "info", env: "test", stream }) },
    );
    app.get("/boom", async () => {
      throw new Error("kaboom");
    });
    await app.ready();
  }, 60_000);
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("writes JSON with a word level, the service and a request id that is echoed back", async () => {
    lines.length = 0;
    const res = await app.inject({ method: "GET", url: "/capabilities", headers: { "x-request-id": "abc-123" } });
    expect(res.headers["x-request-id"]).toBe("abc-123");
    const done = lines.find((l) => l.msg === "request completed")!;
    expect(done).toMatchObject({ level: "info", service: "ignis-api", env: "test", reqId: "abc-123" });
    expect(done.res.statusCode).toBe(401);
    expect(typeof done.responseTime).toBe("number");
    expect(done.time).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("ignores a malformed request id and makes one up", async () => {
    const res = await app.inject({ method: "GET", url: "/capabilities", headers: { "x-request-id": "bad id\n{}" } });
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("does not log the health check", async () => {
    lines.length = 0;
    await app.inject({ method: "GET", url: "/health" });
    expect(lines).toHaveLength(0);
  });

  it("keeps queries, cookies, passwords and emails out of the log, and tags the user", async () => {
    lines.length = 0;
    const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "ana@example.com", password: "supersecret1" } });
    const cookie = `ignis_session=${signup.cookies[0]!.value}`;
    await app.inject({ method: "POST", url: "/auth/login", payload: { email: "nobody@example.com", password: "wrong-password" } });
    await app.inject({ method: "GET", url: "/auth/me?token=SECRET-TICKET", headers: { cookie } });

    const signedUp = events("auth.signup")[0]!;
    expect(signedUp.userId).toBeTruthy();
    expect(events("auth.login_failed")).toHaveLength(1);
    const me = lines.find((l) => l.msg === "request completed" && l.userId === signedUp.userId);
    expect(me).toBeTruthy();

    const all = JSON.stringify(lines);
    for (const secret of ["supersecret1", "wrong-password", "ana@example.com", "nobody@example.com", "SECRET-TICKET", signup.cookies[0]!.value]) {
      expect(all).not.toContain(secret);
    }
  });

  it("logs a 5xx with its stack and answers without internals", async () => {
    lines.length = 0;
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: "internal_error" });
    expect(JSON.stringify(res.json())).not.toContain("kaboom");
    const err = events("http.error")[0]!;
    expect(err).toMatchObject({ level: "error" });
    expect(err.err.message).toBe("kaboom");
    expect(err.err.stack).toContain("kaboom");
  });

  it("warns on unknown routes", async () => {
    lines.length = 0;
    const res = await app.inject({ method: "GET", url: "/nope" });
    expect(res.statusCode).toBe(404);
    expect(events("http.not_found")[0]).toMatchObject({ level: "warn" });
  });
});
