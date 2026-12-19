import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { openDb, type DbHandle } from "./db/client.js";
import { migrateUp } from "./db/migrate.js";
import { createFakeLlm } from "./llm/fake.js";
import { createFakeStt } from "./stt/fake.js";
import type { SttProvider } from "./stt/types.js";

describe("GET /capabilities", () => {
  let handle: DbHandle;
  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
  });
  afterAll(() => handle.close());

  async function capsFor(opts: { llm: boolean; stt?: SttProvider; demoMode?: boolean; liveTranslation?: boolean; diarization?: boolean }) {
    const app = await buildApp({
      db: handle.db,
      webOrigin: "http://localhost:5173",
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: opts.stt ?? createFakeStt(),
      llm: opts.llm ? createFakeLlm({}).llm : null,
      features: { demoMode: opts.demoMode, liveTranslation: opts.liveTranslation, diarization: opts.diarization },
    });
    const email = `caps-${crypto.randomUUID()}@example.com`;
    const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { email, password: "longenough1" } });
    const cookie = `ignis_session=${signup.cookies.find((c) => c.name === "ignis_session")!.value}`;
    const res = await app.inject({ method: "GET", url: "/capabilities", headers: { cookie } });
    const anon = await app.inject({ method: "GET", url: "/capabilities" });
    await app.close();
    return { res, anon };
  }

  it("requires a session", async () => {
    expect((await capsFor({ llm: true })).anon.statusCode).toBe(401);
  });

  it("without an AI key: hints, summary and translate are off", async () => {
    const { res } = await capsFor({ llm: false });
    expect(res.json()).toEqual({
      stt: "fake",
      hints: false,
      summary: false,
      translate: false,
      demoMode: false,
      liveTranslation: false,
      diarization: false,
    });
  });

  it("with an AI key and the fake STT", async () => {
    expect((await capsFor({ llm: true })).res.json()).toEqual({
      stt: "fake",
      hints: true,
      summary: true,
      translate: true,
      demoMode: false,
      liveTranslation: false,
      diarization: false,
    });
  });

  it("reports the real STT provider and demo mode, and nothing else", async () => {
    const stt: SttProvider = { name: "elevenlabs", open: createFakeStt().open };
    const body = (await capsFor({ llm: true, stt, demoMode: true })).res.json();
    expect(body).toEqual({
      stt: "elevenlabs",
      hints: true,
      summary: true,
      translate: true,
      demoMode: true,
      liveTranslation: false,
      diarization: false,
    });
  });

  it("offers live translation only with the flag and an AI, and says when voices are told apart", async () => {
    const on = { liveTranslation: true, diarization: true };
    expect((await capsFor({ llm: true, ...on })).res.json()).toMatchObject(on);
    expect((await capsFor({ llm: false, ...on })).res.json()).toMatchObject({ liveTranslation: false, diarization: true });
  });
});
