import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import WebSocket from "ws";
import { buildApp } from "../app.js";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { SAMPLE, seedSampleData } from "../db/seed.js";
import { meetings, segments } from "../db/schema.js";
import { createFakeLlm } from "../llm/fake.js";
import { createFakeStt } from "../stt/fake.js";
import type { SttHandlers, SttStream } from "../stt/types.js";
import { hints } from "../db/schema.js";

// Loose on purpose: tests poke at fields of many event shapes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LiveMsg = { type: string; [k: string]: any };
const ORIGIN = "http://localhost:5173";
const fakeLlm = createFakeLlm({
  "hint.v1": () => ({ suggestions: [{ suggestion: "postpone", gloss: "adiar", confidence: 0.9 }] }),
  "summary.v1": () => ({ executive: "Resumo.", topics: [], decisions: [], nextSteps: [] }),
  "improvements.v1": () => ({
    improvements: [
      { dimension: "grammar", whatYouSaid: "a", betterVersion: "b", explanation: "c", priority: 1 },
      { dimension: "vocabulary", whatYouSaid: "a", betterVersion: "b", explanation: "c", priority: 2 },
      { dimension: "strength", whatYouSaid: "a", explanation: "c", priority: 3 },
    ],
  }),
});

describe("live socket", () => {
  let handle: DbHandle;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let base: string;
  let cookie: string;
  let other: string;

  const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
    `ignis_session=${res.cookies.find((c) => c.name === "ignis_session")!.value}`;
  const newMeeting = async (c = cookie) =>
    (await app.inject({ method: "POST", url: "/meetings", headers: { cookie: c }, payload: { consent: true } })).json().meeting
      .id as string;

  /** Opens the socket and resolves with it plus every JSON event it receives. */
  const connect = (id: string, headers: Record<string, string> = { cookie, origin: ORIGIN }) =>
    new Promise<{ ws: WebSocket; events: LiveMsg[] }>((resolve, reject) => {
      const ws = new WebSocket(`${base}/ws/meetings/${id}`, { headers });
      const events: LiveMsg[] = [];
      ws.on("message", (d, bin) => !bin && events.push(JSON.parse(d.toString())));
      ws.on("open", () => resolve({ ws, events }));
      ws.on("unexpected-response", (_r, res) => reject(Object.assign(new Error("http"), { status: res.statusCode })));
      ws.on("error", () => {});
    });
  const closed = (ws: WebSocket) => new Promise<number>((r) => ws.on("close", (code) => r(code)));
  const until = async (cond: () => boolean) => {
    for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(cond()).toBe(true);
  };
  const audio = (channel: 0 | 1, ms: number) => Buffer.concat([Buffer.from([channel]), Buffer.alloc(ms * 32)]);

  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    await seedSampleData(handle.db);
    app = await buildApp({
      db: handle.db,
      webOrigin: ORIGIN,
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: createFakeStt({ msPerWord: 100 }),
      llm: fakeLlm.llm,
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    base = `ws://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    cookie = cookieOf(
      await app.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } }),
    );
    other = cookieOf(
      await app.inject({ method: "POST", url: "/auth/signup", payload: { email: "eve@example.com", password: "longenough1" } }),
    );
  });
  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it("refuses a foreign origin, no session, someone else's meeting and an ended meeting", async () => {
    const id = await newMeeting();
    await expect(connect(id, { cookie, origin: "http://evil.example" })).rejects.toMatchObject({ status: 403 });
    await expect(connect(id, { origin: ORIGIN })).rejects.toMatchObject({ status: 401 });
    const stranger = await connect(id, { cookie: other, origin: ORIGIN });
    expect(await closed(stranger.ws)).toBe(4404);

    const done = await newMeeting();
    await app.inject({ method: "POST", url: `/meetings/${done}/end`, headers: { cookie } });
    const late = await connect(done);
    expect(await closed(late.ws)).toBe(4409);
  });

  it("turns audio into partials, then saved finals per channel, and ends the meeting", async () => {
    const id = await newMeeting();
    const { ws, events } = await connect(id);
    const closing = closed(ws);
    await until(() => events.some((e) => e.type === "ready"));

    // 12 words' worth of "me" audio and 3 of "others" (100 ms per fake word).
    for (let i = 0; i < 12; i++) ws.send(audio(0, 100));
    for (let i = 0; i < 3; i++) ws.send(audio(1, 100));
    await until(() => events.some((e) => e.type === "segment.final" && e.segment.speaker === "me"));

    const partial = events.find((e) => e.type === "segment.partial")!;
    expect(partial.text.length).toBeGreaterThan(0);
    const final = events.find((e) => e.type === "segment.final" && e.segment.speaker === "me")!;
    expect(final.segment.text).toContain("Thanks for joining");
    expect(final.segment.endMs).toBeGreaterThanOrEqual(final.segment.startMs);

    ws.send(JSON.stringify({ type: "meeting.end" }));
    await until(() => events.some((e) => e.type === "meeting.ended"));
    expect(events.find((e) => e.type === "meeting.ended")!.status).toBe("processing");
    expect(await closing).toBe(1000);

    const saved = await handle.db.select().from(segments).where(eq(segments.meetingId, id));
    expect(saved.length).toBeGreaterThanOrEqual(2); // the finished sentence + the flushed "others" one
    expect(saved.map((s) => s.speaker)).toEqual(expect.arrayContaining(["me", "others"]));
    await app.jobs.idle();
    const [done] = await handle.db.select().from(meetings).where(eq(meetings.id, id));
    expect(done!.status).toBe("ready");
  }, 15000);

  it("answers a manual hint request, stores it, and records when it is accepted", async () => {
    const id = await newMeeting();
    const { ws, events } = await connect(id);
    await until(() => events.some((e) => e.type === "ready"));
    for (let i = 0; i < 4; i++) ws.send(audio(0, 100)); // a few words in progress
    await until(() => events.filter((e) => e.type === "segment.partial").length >= 4);

    ws.send(JSON.stringify({ type: "hint.request" }));
    await until(() => events.some((e) => e.type === "hint.result"));
    expect(events.some((e) => e.type === "hint.started" && e.trigger === "manual")).toBe(true);
    const { hint } = events.find((e) => e.type === "hint.result")!;
    expect(hint.suggestions[0]).toMatchObject({ suggestion: "postpone", gloss_pt: "adiar" });
    expect(hint.trigger).toBe("manual");

    ws.send(JSON.stringify({ type: "hint.accept", hintId: hint.id }));
    for (let i = 0; i < 40; i++) {
      const [row] = await handle.db.select().from(hints).where(eq(hints.id, hint.id));
      if (row!.accepted) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const [row] = await handle.db.select().from(hints).where(eq(hints.id, hint.id));
    expect(row).toMatchObject({ accepted: true, triggerType: "manual" });
    ws.close();
  });

  it("fires an automatic hint when the person goes quiet in the middle of a sentence", async () => {
    const id = await newMeeting();
    const { ws, events } = await connect(id);
    await until(() => events.some((e) => e.type === "ready"));
    for (let i = 0; i < 4; i++) ws.send(audio(0, 100)); // partial "Thanks for joining everyone," ... then silence
    // No more audio: after 1.2 s without change the detector must ask for a hint by itself.
    await new Promise((r) => setTimeout(r, 1500));
    await until(() => events.some((e) => e.type === "hint.result"));
    expect(events.find((e) => e.type === "hint.started")!.trigger).toBe("auto");
    ws.close();
  });

  it("does not pay for a hint when there is nothing to complete", async () => {
    const before = fakeLlm.calls.filter((c) => c.prompt === "hint.v1").length;
    const id = await newMeeting();
    const { ws, events } = await connect(id);
    await until(() => events.some((e) => e.type === "ready"));
    ws.send(JSON.stringify({ type: "hint.request" }));
    await new Promise((r) => setTimeout(r, 300));
    expect(fakeLlm.calls.filter((c) => c.prompt === "hint.v1").length).toBe(before);
    ws.close();
  });

  it("ignores malformed frames without dropping the connection", async () => {
    const id = await newMeeting();
    const { ws, events } = await connect(id);
    await until(() => events.some((e) => e.type === "ready"));
    ws.send("not json");
    ws.send(Buffer.from([9, 1, 2, 3]));
    ws.send(Buffer.from([0]));
    await new Promise((r) => setTimeout(r, 200));
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
  });

  it("does not hammer the provider when it rejects the key", async () => {
    let opens = 0;
    const broken = await buildApp({
      db: handle.db,
      webOrigin: ORIGIN,
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      stt: {
        name: "broken",
        async open(_o, h) {
          opens++;
          setTimeout(() => h.onError("auth_error"), 20);
          return { send() {}, close() {} };
        },
      },
    });
    await broken.listen({ port: 0, host: "127.0.0.1" });
    const brokenBase = `ws://127.0.0.1:${(broken.server.address() as { port: number }).port}`;
    try {
      const c = cookieOf(
        await broken.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } }),
      );
      const id = (await broken.inject({ method: "POST", url: "/meetings", headers: { cookie: c }, payload: { consent: true } })).json()
        .meeting.id as string;
      const ws = new WebSocket(`${brokenBase}/ws/meetings/${id}`, { headers: { cookie: c, origin: ORIGIN } });
      const events: LiveMsg[] = [];
      ws.on("message", (d, bin) => !bin && events.push(JSON.parse(d.toString())));
      await new Promise((r) => ws.on("open", r));
      for (let i = 0; i < 30; i++) {
        ws.send(audio(0, 100)); // 3 s of audio frames
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(opens).toBe(1);
      expect(events.filter((e) => e.type === "error")).toEqual([{ type: "error", code: "stt_auth_error" }]);
      ws.close();
    } finally {
      await broken.close();
    }
  }, 15000);

  describe("when the connection goes away", () => {
    const statusOf = async (id: string) => (await handle.db.select().from(meetings).where(eq(meetings.id, id)))[0]!.status;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it("ends a meeting nobody came back to, but not one that reconnected in time", async () => {
      const gone = await newMeeting();
      const back = await newMeeting();
      const a = await connect(gone);
      const b = await connect(back);
      a.ws.close();
      b.ws.close();
      await pause(200);

      const t0 = Date.now();
      await app.live.sweep(t0 + 60_000);
      expect(await statusOf(gone)).toBe("live"); // still inside the 2 min window

      const again = await connect(back); // reconnects at minute one
      await app.live.sweep(t0 + 130_000);
      expect(await statusOf(gone)).toBe("processing");
      expect(await statusOf(back)).toBe("live");
      await app.jobs.idle();
      expect(await statusOf(gone)).toBe("ready");

      again.ws.send(JSON.stringify({ type: "meeting.end" }));
      await until(() => again.events.some((e) => e.type === "meeting.ended"));
    }, 15000);

    it("also ends a meeting whose socket never opened", async () => {
      const id = await newMeeting();
      const t0 = Date.now();
      await app.live.sweep(t0);
      expect(await statusOf(id)).toBe("live");
      await app.live.sweep(t0 + 121_000);
      expect(await statusOf(id)).toBe("processing");
      await app.jobs.idle();
    });

    it("closes the socket with 4410 when the meeting is deleted", async () => {
      const id = await newMeeting();
      const { ws, events } = await connect(id);
      await until(() => events.some((e) => e.type === "ready"));
      const closing = closed(ws);
      const res = await app.inject({ method: "DELETE", url: `/meetings/${id}`, headers: { cookie } });
      expect(res.statusCode).toBe(204);
      expect(await closing).toBe(4410);
    });

    it("tells the client where the clock is and keeps the last minute as hint context", async () => {
      const id = await newMeeting();
      await handle.db.insert(segments).values({
        meetingId: id,
        speaker: "others",
        text: "Could you share the quarterly forecast before the call?",
        lang: "en",
        startMs: 0,
        endMs: 1000,
      });
      const { ws, events } = await connect(id);
      await until(() => events.some((e) => e.type === "ready"));
      expect(events.find((e) => e.type === "ready")).toMatchObject({ lang: "en", elapsedMs: expect.any(Number) });

      ws.send(JSON.stringify({ type: "hint.request" }));
      await until(() => events.some((e) => e.type === "hint.result"));
      expect(fakeLlm.calls.at(-1)!.input).toContain("quarterly forecast");
      ws.close();
    });

    it("reopens the speech service quietly when it hits its session time limit", async () => {
      let opens = 0;
      const limited = await buildApp({
        db: handle.db,
        webOrigin: ORIGIN,
        auth: { sessionSecret: "s".repeat(32), secureCookies: false },
        stt: {
          name: "limited",
          async open(_o, h) {
            const n = ++opens;
            return {
              send() {
                if (n === 1) {
                  h.onPartial("we should postpone the");
                  setTimeout(() => h.onError("session_time_limit_exceeded"), 10);
                }
              },
              close() {},
            };
          },
        },
      });
      await limited.listen({ port: 0, host: "127.0.0.1" });
      try {
        const c = cookieOf(
          await limited.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } }),
        );
        const id = (await limited.inject({ method: "POST", url: "/meetings", headers: { cookie: c }, payload: { consent: true } })).json()
          .meeting.id as string;
        const ws = new WebSocket(`ws://127.0.0.1:${(limited.server.address() as { port: number }).port}/ws/meetings/${id}`, {
          headers: { cookie: c, origin: ORIGIN },
        });
        const events: LiveMsg[] = [];
        ws.on("message", (d, bin) => !bin && events.push(JSON.parse(d.toString())));
        await new Promise((r) => ws.on("open", r));
        ws.send(audio(0, 100));
        await until(() => events.some((e) => e.type === "segment.final"));
        expect(events.find((e) => e.type === "segment.final")!.segment.text).toBe("we should postpone the");
        ws.send(audio(0, 100));
        await until(() => opens === 2);
        expect(events.some((e) => e.type === "error")).toBe(false);
        ws.close();
      } finally {
        await limited.close();
      }
    });
  });

  it("asks the speech service to tell voices apart only on the channel of the other people", async () => {
    const opens: Array<{ lang: string; diarize?: boolean }> = [];
    const spying = await buildApp({
      db: handle.db,
      webOrigin: ORIGIN,
      auth: { sessionSecret: "s".repeat(32), secureCookies: false },
      features: { diarization: true },
      stt: {
        name: "spy",
        async open(o) {
          opens.push(o);
          return { send() {}, close() {} };
        },
      },
    });
    await spying.listen({ port: 0, host: "127.0.0.1" });
    try {
      const c = cookieOf(
        await spying.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } }),
      );
      const id = (await spying.inject({ method: "POST", url: "/meetings", headers: { cookie: c }, payload: { consent: true } })).json()
        .meeting.id as string;
      const ws = new WebSocket(`ws://127.0.0.1:${(spying.server.address() as { port: number }).port}/ws/meetings/${id}`, {
        headers: { cookie: c, origin: ORIGIN },
      });
      await new Promise((r) => ws.on("open", r));
      ws.send(audio(0, 100));
      ws.send(audio(1, 100));
      await until(() => opens.length === 2);
      expect(opens.map((o) => [o.diarize])).toEqual([[false], [true]]); // mic first, then the tab
      ws.close();
    } finally {
      await spying.close();
    }
  });

  describe("voices", () => {
    type Open = (o: { lang: string; diarize?: boolean }, h: SttHandlers) => Promise<SttStream>;
    /** A server whose speech service is scripted, with one logged-in person and helpers to talk to it. */
    async function scripted(open: Open) {
      const server = await buildApp({
        db: handle.db,
        webOrigin: ORIGIN,
        auth: { sessionSecret: "s".repeat(32), secureCookies: false },
        features: { diarization: true },
        stt: { name: "scripted", open },
      });
      await server.listen({ port: 0, host: "127.0.0.1" });
      const c = cookieOf(
        await server.inject({ method: "POST", url: "/auth/login", payload: { email: SAMPLE.email, password: SAMPLE.password } }),
      );
      const create = async () =>
        (await server.inject({ method: "POST", url: "/meetings", headers: { cookie: c }, payload: { consent: true } })).json().meeting
          .id as string;
      const join = async (id: string) => {
        const port = (server.server.address() as { port: number }).port;
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/meetings/${id}`, { headers: { cookie: c, origin: ORIGIN } });
        const events: LiveMsg[] = [];
        ws.on("message", (d, bin) => !bin && events.push(JSON.parse(d.toString())));
        await new Promise((r) => ws.on("open", r));
        return { ws, events };
      };
      const rows = (id: string) =>
        handle.db.select().from(segments).where(eq(segments.meetingId, id)).orderBy(asc(segments.startMs), asc(segments.createdAt));
      return { server, c, create, join, rows };
    }

    it("labels each voice of the other people, and keeps the microphone as me", async () => {
      const t = await scripted(async (_o, h) => {
        let n = 0;
        return {
          send() {
            if (++n !== 1) return;
            h.onPartial("Sure", null); // voice not known yet
            h.onPartial("Sure thanks", "speaker_0");
            h.onFinal("Sure thanks.", "speaker_0");
            h.onPartial("Can you", "speaker_1");
            h.onFinal("Can you send it?", "speaker_1");
          },
          close() {},
        };
      });
      try {
        const id = await t.create();
        const { ws, events } = await t.join(id);
        ws.send(audio(1, 100));
        await until(() => events.filter((e) => e.type === "segment.final").length === 2);
        const partials = events.filter((e) => e.type === "segment.partial");
        expect(partials.map((e) => e.speakerKey)).toEqual([null, "others:0", "others:1"]);
        const finals = events.filter((e) => e.type === "segment.final").map((e) => e.segment);
        expect(finals.map((f) => f.speakerKey)).toEqual(["others:0", "others:1"]);
        expect(finals[0]!.utterance).not.toBe(finals[1]!.utterance);
        expect(partials[0]!.utterance).toBe(partials[1]!.utterance); // same sentence, voice just resolved
        expect(partials[1]!.utterance).toBe(finals[0]!.utterance);

        ws.send(audio(0, 100));
        await until(() => events.some((e) => e.type === "segment.final" && e.segment.speaker === "me"));
        const me = events.find((e) => e.type === "segment.final" && e.segment.speaker === "me")!;
        expect(me.segment.speakerKey).toBe("me");

        expect((await t.rows(id)).map((r) => [r.speaker, r.speakerIdx])).toEqual(
          expect.arrayContaining([
            ["others", 0],
            ["others", 1],
          ]),
        );
        const detail = (await t.server.inject({ method: "GET", url: `/meetings/${id}`, headers: { cookie: t.c } })).json();
        expect(detail.segments.map((x: { speakerKey: string | null }) => x.speakerKey)).toEqual(
          expect.arrayContaining(["others:0", "others:1"]),
        );
        ws.close();
      } finally {
        await t.server.close();
      }
    });

    it("gives two voices confirmed together the same utterance and different speakers", async () => {
      const t = await scripted(async (_o, h) => {
        let n = 0;
        return {
          send() {
            if (++n !== 1) return;
            h.onFinal("Yes.", "speaker_0");
            h.onFinal("Great, see you.", "speaker_1");
          },
          close() {},
        };
      });
      try {
        const { ws, events } = await t.join(await t.create());
        ws.send(audio(1, 100));
        await until(() => events.filter((e) => e.type === "segment.final").length === 2);
        const [a, b] = events.filter((e) => e.type === "segment.final").map((e) => e.segment);
        expect(a.utterance).toBe(b.utterance);
        expect([a.speakerKey, b.speakerKey]).toEqual(["others:0", "others:1"]);
        ws.close();
      } finally {
        await t.server.close();
      }
    });

    it("rewrites earlier segments and tells the client when two voices turn out to be one", async () => {
      const t = await scripted(async (_o, h) => {
        let n = 0;
        return {
          send() {
            if (++n === 1) {
              h.onFinal("One.", "speaker_0");
              h.onFinal("Two.", "speaker_1");
            }
            if (n === 2) h.onSpeakersMerged?.("speaker_1", "speaker_0");
            if (n === 3) h.onFinal("Three.", "speaker_1");
          },
          close() {},
        };
      });
      try {
        const id = await t.create();
        const { ws, events } = await t.join(id);
        ws.send(audio(1, 100));
        await until(() => events.filter((e) => e.type === "segment.final").length === 2);
        ws.send(audio(1, 100));
        await until(() => events.some((e) => e.type === "speaker.merged"));
        expect(events.find((e) => e.type === "speaker.merged")).toEqual({ type: "speaker.merged", from: "others:1", to: "others:0" });
        ws.send(audio(1, 100));
        await until(() => events.filter((e) => e.type === "segment.final").length === 3);
        expect(events.filter((e) => e.type === "segment.final").at(-1)!.segment.speakerKey).toBe("others:0"); // the old name now means voice 0
        for (let i = 0; i < 50 && (await t.rows(id)).some((r) => r.speakerIdx !== 0); i++) await new Promise((r) => setTimeout(r, 50));
        expect((await t.rows(id)).map((r) => r.speakerIdx)).toEqual([0, 0, 0]);
        ws.close();
      } finally {
        await t.server.close();
      }
    });

    it("never reuses a number after a reconnect, even if the service calls a voice by the same name again", async () => {
      const t = await scripted(async (_o, h) => {
        let n = 0;
        return {
          send() {
            if (++n === 1) h.onFinal("Hello.", "speaker_0"); // every new session starts counting at speaker_0
          },
          close() {},
        };
      });
      try {
        const id = await t.create();
        const first = await t.join(id);
        first.ws.send(audio(1, 100));
        await until(() => first.events.some((e) => e.type === "segment.final"));
        first.ws.close();
        await new Promise((r) => setTimeout(r, 200));

        const second = await t.join(id);
        second.ws.send(audio(1, 100));
        await until(() => second.events.some((e) => e.type === "segment.final"));
        expect(second.events.find((e) => e.type === "segment.final")!.segment.speakerKey).toBe("others:1");
        second.ws.close();
      } finally {
        await t.server.close();
      }
    });
  });
});
