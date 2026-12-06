import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeStt } from "./stt/fake.js";
import { buildApp } from "./app.js";
import { openDb, type DbHandle } from "./db/client.js";

describe("GET /health", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    handle = await openDb({});
    app = await buildApp({
      db: handle.db,
      webOrigin: "http://localhost:5173",
      auth: { sessionSecret: "x".repeat(32), secureCookies: false },
      stt: createFakeStt({ msPerWord: 50 }),
    });
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("answers ok when the database responds", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: "ok" });
  });

  it("answers 503 when the database is gone", async () => {
    await handle.close();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: "error", db: "unreachable" });
  });
});
