import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import WebSocket from "ws";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { meetings, translations, usageEvents, users } from "../db/schema.js";
import { LlmError, type Llm } from "../llm/client.js";
import { createFakeLlm } from "../llm/fake.js";
import { createMeter, readUsage, saveUsage, type MeterLimits } from "./meter.js";
import type { SttHandlers, SttProvider } from "../stt/types.js";

// The translation protocol of the live socket (#94), with a speech service the test speaks through.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LiveMsg = { type: string; [k: string]: any };
const ORIGIN = "http://localhost:5173";

describe("live translation", () => {
  let handle: DbHandle;
  const cleanup: (() => Promise<unknown>)[] = [];
  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
  }, 60_000);
  afterAll(async () => {
    for (const f of cleanup) await f();
    await handle.close();
  }, 60_000);

  const until = async (cond: () => boolean) => {
    for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 25));
    expect(cond()).toBe(true);
  };

  async function setup(
    opts: {
      llm?: Llm | null;
      liveTranslation?: boolean;
      native?: "en" | "pt";
      failOn?: string;
      slowMs?: number;
      limits?: Partial<MeterLimits>;
    } = {},
  ) {
    const voice: Partial<Record<"me" | "others", SttHandlers>> = {};
    const stt: SttProvider = {
      name: "fake",
      async open({ diarize }, handlers) {
        voice[diarize ? "others" : "me"] = handlers; // only the other people's channel is diarized
        return { send() {}, close() {} };
      },
    };
    const fake = createFakeLlm({}, async function* (req) {
      const said = /<fala>([\s\S]*)<\/fala>/.exec(req.input)![1]!;
      if (opts.failOn && said.includes(opts.failOn)) throw new LlmError("request_failed", 529);
      await new Promise((r) => setTimeout(r, opts.slowMs ?? 5));
      yield `[${req.vars!.code}] `;
      yield said;
      req.onUsage?.({ provider: "fake", model: "fake", inputTokens: 100, outputTokens: 10 });
    });
    const app = await buildApp({
      db: handle.db,
      webOrigin: ORIGIN,
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt,
      translationLimits: opts.limits,
      llm: opts.llm === undefined ? fake.llm : opts.llm,
      features: { liveTranslation: opts.liveTranslation ?? true, diarization: true, autoStutterDetector: false },
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    cleanup.push(() => app.close());
    const email = `t-${crypto.randomUUID()}@example.com`;
    const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { email, password: "longenough1" } });
    const cookie = `ignis_session=${signup.cookies.find((c) => c.name === "ignis_session")!.value}`;
    await handle.db
      .update(users)
      .set({ nativeLang: opts.native ?? "pt" })
      .where(eq(users.email, email));
    const created = await app.inject({
      method: "POST",
      url: "/meetings",
      headers: { cookie },
      payload: { consent: true, meetingLang: "en" },
    });
    const id = created.json().meeting.id as string;

    const connect = async () => {
      const port = (app.server.address() as { port: number }).port;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/meetings/${id}`, { headers: { cookie, origin: ORIGIN } });
      const events: LiveMsg[] = [];
      ws.on("message", (d, bin) => !bin && events.push(JSON.parse(d.toString())));
      ws.on("error", () => {});
      await until(() => events.some((e) => e.type === "ready"));
      const of = (type: string) => events.filter((e) => e.type === type);
      const send = (m: object) => ws.send(JSON.stringify(m));
      /** Opens both speech streams, as the first audio does. */
      const speak = async () => {
        delete voice.me;
        delete voice.others;
        for (const ch of [0, 1]) ws.send(Buffer.concat([Buffer.from([ch]), Buffer.alloc(320)]));
        await until(() => !!voice.me && !!voice.others);
      };
      const start = async (direction?: string) => {
        const n = of("translation.state").length;
        send({ type: "translation.start", direction });
        await until(() => of("translation.state").length > n);
      };
      return { ws, events, of, send, speak, start };
    };
    const rows = () => handle.db.select().from(translations).where(eq(translations.meetingId, id));
    return { app, id, cookie, connect, rows, voice, calls: fake.calls };
  }

  it("is off until asked for, then goes from draft to a saved final tied to its segment", async () => {
    const s = await setup();
    const c = await s.connect();
    expect(c.of("ready")[0]).toMatchObject({ translation: { on: false, direction: "others_to_native" }, diarization: true });
    await c.speak();
    s.voice.others!.onPartial("nothing to pay yet", "0");
    s.voice.others!.onFinal("Nothing to pay yet.", "0");
    await until(() => c.of("segment.final").length === 1);

    await c.start();
    expect(c.of("translation.state")).toEqual([{ type: "translation.state", on: true, direction: "others_to_native" }]);
    s.voice.others!.onPartial("We moved the date. Can you tell them", "0");
    await until(() => c.of("translation.partial").some((e) => e.text.endsWith("Can you tell them")));
    const draft = c.of("translation.partial").at(-1)!;
    expect(draft.speakerKey).toBe("others:0");
    expect(draft.text.slice(0, draft.stableChars)).toBe("[pt] We moved the date.");

    s.voice.others!.onFinal("We moved the date. Can you tell them?", "0");
    await until(() => c.of("translation.final").length === 1);
    const segment = c.of("segment.final")[1]!.segment;
    const final = c.of("translation.final")[0]!;
    expect(final).toMatchObject({
      segmentId: segment.id,
      utterance: draft.utterance,
      speakerKey: "others:0",
      text: "[pt] We moved the date. [pt] Can you tell them?",
    });
    expect(await s.rows()).toMatchObject([
      { id: final.id, sourceSegmentId: segment.id, sourceText: segment.text, translatedText: final.text, direction: "others_to_native" },
    ]);
    const detail = await s.app.inject({ method: "GET", url: `/meetings/${s.id}`, headers: { cookie: s.cookie } });
    expect(detail.json().translations).toHaveLength(1);

    // The microphone is not part of this direction.
    s.voice.me!.onFinal("Eu respondo depois.", null);
    await until(() => c.of("segment.final").length === 3);
    expect(s.calls.some((x) => x.input.includes("Eu respondo"))).toBe(false);
  });

  it("gives each of two voices its own translation", async () => {
    const s = await setup();
    const c = await s.connect();
    await c.speak();
    await c.start();
    s.voice.others!.onFinal("I can do it.", "0");
    s.voice.others!.onFinal("So can I.", "1");
    await until(() => c.of("translation.final").length === 2);
    const byVoice = Object.fromEntries(c.of("translation.final").map((e) => [e.speakerKey, e.text]));
    expect(byVoice).toEqual({ "others:0": "[pt] I can do it.", "others:1": "[pt] So can I." });
  });

  it("translates both ways when asked", async () => {
    const s = await setup();
    const c = await s.connect();
    await c.speak();
    await c.start("both");
    s.voice.me!.onFinal("Eu mando hoje.", null);
    s.voice.others!.onFinal("Great, thanks.", "0");
    await until(() => c.of("translation.final").length === 2);
    expect((await s.rows()).map((r) => [r.direction, r.translatedText]).sort()).toEqual([
      ["me_to_meeting", "[en] Eu mando hoje."],
      ["others_to_native", "[pt] Great, thanks."],
    ]);
  });

  it("stops at once: what is in flight is dropped and nothing more is paid for", async () => {
    const s = await setup({ slowMs: 300 });
    const c = await s.connect();
    await c.speak();
    await c.start();
    s.voice.others!.onFinal("This one is on its way.", "0");
    await until(() => s.calls.length === 1);
    c.send({ type: "translation.stop" });
    await until(() => c.of("translation.state").length === 2);
    expect(c.of("translation.state")[1]).toMatchObject({ on: false, direction: "others_to_native" });
    s.voice.others!.onPartial("and this one never starts", "0");
    s.voice.others!.onFinal("And this one never starts.", "0");
    await new Promise((r) => setTimeout(r, 700));
    expect(s.calls).toHaveLength(1);
    expect(c.of("translation.final")).toEqual([]);
    expect(c.of("error")).toEqual([]);
    expect(await s.rows()).toEqual([]);
  });

  it("is still on after a reconnect", async () => {
    const s = await setup();
    const first = await s.connect();
    await first.start("both");
    const gone = new Promise((r) => first.ws.on("close", r));
    first.ws.close();
    await gone;
    const c = await s.connect();
    expect(c.of("ready")[0]!.translation).toEqual({ on: true, direction: "both" });
    await c.speak();
    s.voice.others!.onFinal("Are you back?", "0");
    await until(() => c.of("translation.final").length === 1);
  });

  it("says which line failed and goes on with the next", async () => {
    const s = await setup({ failOn: "broken" });
    const c = await s.connect();
    await c.speak();
    await c.start();
    s.voice.others!.onFinal("This is broken.", "0");
    await until(() => c.of("error").length === 1);
    const segment = c.of("segment.final")[0]!.segment;
    expect(c.of("error")[0]).toEqual({
      type: "error",
      code: "translation_failed",
      segmentId: segment.id,
      utterance: segment.utterance,
    });
    s.voice.others!.onFinal("This one works.", "0");
    await until(() => c.of("translation.final").length === 1);
  });

  it("translates what is confirmed while the meeting ends", async () => {
    const s = await setup();
    const c = await s.connect();
    await c.speak();
    await c.start();
    c.send({ type: "meeting.end" });
    await new Promise((r) => setTimeout(r, 100));
    s.voice.others!.onFinal("Bye, everyone.", "0");
    await until(() => c.of("meeting.ended").length === 1);
    expect(await s.rows()).toMatchObject([{ translatedText: "[pt] Bye, everyone." }]);
  });

  it.each([
    ["no_llm", { llm: null }],
    ["disabled", { liveTranslation: false }],
    ["same_language", { native: "en" as const }],
  ])("refuses to start with the reason: %s", async (reason, opts) => {
    const s = await setup(opts);
    const c = await s.connect();
    c.send({ type: "translation.start" });
    await until(() => c.of("error").length === 1);
    expect(c.of("error")[0]).toEqual({ type: "error", code: "translation_unavailable", reason });
    expect(c.of("translation.state")).toEqual([]);
    await c.speak();
    s.voice.others!.onFinal("Nobody translates this.", "0");
    await until(() => c.of("segment.final").length === 1);
    expect(s.calls).toEqual([]);
  });

  const usageOf = (id: string) => handle.db.select().from(usageEvents).where(eq(usageEvents.meetingId, id));

  it("saves what the meeting used, and deleting the meeting deletes it", async () => {
    const s = await setup();
    const c = await s.connect();
    await c.speak();
    await c.start();
    s.voice.others!.onFinal("Hello, everyone.", "0");
    await until(() => c.of("translation.final").length === 1);
    c.send({ type: "meeting.end" });
    await until(() => c.of("meeting.ended").length === 1);
    let saved = await usageOf(s.id);
    for (let i = 0; i < 100 && !saved.length; i++) {
      await new Promise((r) => setTimeout(r, 25));
      saved = await usageOf(s.id);
    }
    expect(saved).toMatchObject([
      { kind: "llm", feature: "translation", provider: "fake", model: "fake", calls: 1, inputTokens: 100, outputTokens: 10, chars: 16 },
    ]);
    expect(saved[0]!.seconds).toBeGreaterThanOrEqual(1);
    await handle.db.delete(meetings).where(eq(meetings.id, s.id));
    expect(await usageOf(s.id)).toEqual([]);
  });

  it("over the calls of the meeting, says so once and goes on with whole sentences", async () => {
    const s = await setup({ limits: { callsPerMeeting: 1 } });
    const c = await s.connect();
    await c.speak();
    await c.start();
    s.voice.others!.onFinal("First one.", "0");
    await until(() => c.of("translation.final").length === 1);
    s.voice.others!.onPartial("can you send it", "0");
    s.voice.others!.onPartial("can you send it to", "0");
    await until(() => c.of("error").length === 1);
    expect(c.of("error")).toEqual([{ type: "error", code: "translation_limit", reason: "per_meeting" }]);
    s.voice.others!.onFinal("Can you send it to me?", "0");
    await until(() => c.of("translation.final").length === 2);
    expect(c.of("translation.partial")).toEqual([]);
    expect(c.of("error")).toHaveLength(1);
  });

  it("does not give a fresh allowance after a restart: the count comes from the database", async () => {
    const s = await setup({ limits: { callsPerMeeting: 3, maxMinutes: 10 } });
    await handle.db.insert(usageEvents).values({ meetingId: s.id, kind: "llm", feature: "translation", calls: 3, seconds: 60 });
    const c = await s.connect();
    await c.speak();
    await c.start();
    s.voice.others!.onPartial("can you send it", "0");
    await until(() => c.of("error").length === 1);
    expect(c.of("error")[0]).toMatchObject({ code: "translation_limit" });
  });

  it("switches off when the time is over, with the reason, and does not start again", async () => {
    const s = await setup({ limits: { maxMinutes: 1 / 60 } }); // one second
    const c = await s.connect();
    await c.start();
    await until(() => c.of("error").length === 1);
    const over = { type: "error", code: "translation_unavailable", reason: "time_limit" };
    expect(c.of("error")).toEqual([over]);
    expect(c.of("translation.state").at(-1)).toMatchObject({ on: false });
    c.send({ type: "translation.start" });
    await until(() => c.of("error").length === 2);
    expect(c.of("error")[1]).toEqual(over);
    // The meeting itself goes on.
    await c.speak();
    s.voice.others!.onFinal("Still here.", "0");
    await until(() => c.of("segment.final").length === 1);
  });

  it("keeps what could not be saved for the next time", async () => {
    const s = await setup();
    const meter = createMeter();
    meter.callStarted();
    await expect(saveUsage(handle.db, crypto.randomUUID(), meter)).rejects.toThrow();
    meter.callStarted();
    await saveUsage(handle.db, s.id, meter);
    await saveUsage(handle.db, s.id, meter); // nothing new: no row
    expect(await usageOf(s.id)).toHaveLength(1);
    expect(await readUsage(handle.db, s.id)).toEqual({ calls: 2, inputTokens: 0, outputTokens: 0, chars: 0, seconds: 0 });
  });
});
