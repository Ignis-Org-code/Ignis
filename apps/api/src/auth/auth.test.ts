import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createFakeStt } from "../stt/fake.js";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { SAMPLE, seedSampleData } from "../db/seed.js";
import { users } from "../db/schema.js";
import { hashPassword, verifyPassword } from "./password.js";
import { createSessionToken, readSessionToken } from "./session.js";

const SECRET = "s".repeat(32);

describe("password hashing", () => {
  it("verifies the right password and rejects others, with a different salt each time", async () => {
    const a = await hashPassword("correct horse");
    expect(a).not.toContain("correct horse");
    expect(a).not.toBe(await hashPassword("correct horse"));
    expect(await verifyPassword("correct horse", a)).toBe(true);
    expect(await verifyPassword("wrong", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("session token", () => {
  it("round-trips, and rejects tampering, wrong secret and expiry", () => {
    const t = createSessionToken("u1", SECRET);
    expect(readSessionToken(t, SECRET)).toBe("u1");
    expect(readSessionToken(t, "o".repeat(32))).toBeNull();
    expect(readSessionToken(t.replace(/^./, "A"), SECRET)).toBeNull();
    expect(readSessionToken(t, SECRET, Date.now() + 8 * 24 * 3600 * 1000)).toBeNull();
    expect(readSessionToken(undefined, SECRET)).toBeNull();
  });
});

describe("auth routes", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const cookieOf = (res: { cookies: { name: string; value: string }[] }) => {
    const c = res.cookies.find((x) => x.name === "ignis_session");
    return c ? `ignis_session=${c.value}` : "";
  };

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    await seedSampleData(handle.db);
    app = await buildApp({
      db: handle.db,
      webOrigin: "http://localhost:5173",
      auth: { sessionSecret: SECRET, secureCookies: false },
      stt: createFakeStt({ msPerWord: 50 }),
    });
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  const signup = (body: unknown) => app.inject({ method: "POST", url: "/auth/signup", payload: body as object });

  it("signup creates the user with a hashed password, its own workspace, and a session", async () => {
    const res = await signup({ email: "  New@Example.com ", password: "longenough1", name: "New" });
    expect(res.statusCode).toBe(201);
    expect(res.json().user).toMatchObject({ email: "new@example.com", name: "New", isAdmin: true });
    expect(res.json().user).not.toHaveProperty("passwordHash");
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toContain("HttpOnly");

    const [row] = await handle.db.select().from(users).where(eq(users.email, "new@example.com"));
    expect(row!.passwordHash).toMatch(/^scrypt\$/);
    expect(row!.passwordHash).not.toContain("longenough1");

    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: cookieOf(res) } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe("new@example.com");
  });

  it("signup rejects duplicate emails (case-insensitive), weak passwords and bad emails", async () => {
    expect((await signup({ email: "NEW@example.com", password: "longenough1" })).statusCode).toBe(409);
    expect((await signup({ email: "a@b.com", password: "short" })).statusCode).toBe(400);
    expect((await signup({ email: "not-an-email", password: "longenough1" })).statusCode).toBe(400);
    expect((await signup({})).statusCode).toBe(400);
  });

  it("login works with the right password and gives the same error for wrong password and unknown email", async () => {
    const ok = await app.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } });
    expect(ok.statusCode).toBe(200);
    expect(cookieOf(ok)).not.toBe("");

    const wrong = await app.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: "nope-nope-nope" } });
    const unknown = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "ghost@example.com", password: "nope-nope-nope" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it("protected routes answer 401 without a session or with a forged one", async () => {
    expect((await app.inject({ method: "GET", url: "/auth/me" })).statusCode).toBe(401);
    const forged = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: "ignis_session=abc.def" } });
    expect(forged.statusCode).toBe(401);
  });

  it("logout clears the cookie", async () => {
    const res = await app.inject({ method: "POST", url: "/auth/logout" });
    expect(res.statusCode).toBe(204);
    expect(String(res.headers["set-cookie"])).toMatch(/ignis_session=;/);
  });

  it("a user whose session points to a deleted account is treated as signed out", async () => {
    const res = await signup({ email: "gone@example.com", password: "longenough1" });
    const cookie = cookieOf(res);
    await handle.db.delete(users).where(eq(users.email, "gone@example.com"));
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(401);
  });
});
