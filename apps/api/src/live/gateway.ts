import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { and, asc, eq, gte, max } from "drizzle-orm";
import { z } from "zod";
import { requestHint, type ContextLine } from "../ai/hints.js";
import { detectStutter } from "../ai/stutter.js";
import { createTranslator, type Translator } from "../ai/translate.js";
import { hints, meetings, segments, translations, users } from "../db/schema.js";
import type { Llm } from "../llm/client.js";
import { toAuthUser } from "../auth/routes.js";
import { endLiveMeeting } from "../meetings/service.js";
import { createMeter, readUsage, saveUsage, type Meter, type MeterLimits } from "./meter.js";
import type { WsTokens } from "./ws-token.js";
import { speakerKey } from "./speakers.js";
import type { SttProvider, SttSpeakerId, SttStream } from "../stt/types.js";

// Live socket for one meeting: GET /ws/meetings/:id (cookie session, same origin as the web app).
//
// Client -> server
//   binary  [channel byte: 0 = me, 1 = others][PCM s16le mono 16 kHz]   (the doc's `audio.chunk`)
//   text    {"type":"meeting.end"|"hint.request"|"hint.accept"|"translation.start"|"translation.stop"}
// Server -> client (JSON text)
//   ready, segment.partial, segment.final, speaker.merged, hint.started, hint.result,
//   translation.state, translation.partial, translation.final, meeting.ended, error
//
// Transcript text is never logged: it is the user's private speech.

export type LiveEvent =
  | { type: "ready"; meetingId: string; elapsedMs: number; lang: "en" | "pt"; translation: TranslationState; diarization: boolean }
  | ({ type: "translation.state" } & TranslationState)
  | { type: "translation.partial"; utterance: string; speakerKey: string | null; text: string; stableChars: number }
  | { type: "translation.final"; id: string; segmentId: string; utterance: string; speakerKey: string | null; text: string }
  | { type: "segment.partial"; speaker: Speaker; speakerKey: string | null; utterance: string; text: string }
  | {
      type: "segment.final";
      segment: { id: string; speaker: Speaker; speakerKey: string | null; utterance: string; text: string; startMs: number; endMs: number };
    }
  | { type: "speaker.merged"; from: string; to: string }
  | { type: "meeting.ended"; status: string }
  | { type: "error"; code: string }
  | { type: string; [k: string]: unknown };

type Speaker = "me" | "others";
const DIRECTIONS = ["others_to_native", "me_to_meeting", "both"] as const;
type Direction = (typeof DIRECTIONS)[number];
type TranslationState = { on: boolean; direction: Direction };
const TRANSLATION_OFF: TranslationState = { on: false, direction: "others_to_native" };
/** What belongs to the meeting and not to one socket. */
type Room = { translation: TranslationState; meter: Meter };
const SAVE_USAGE_MS = 60_000;
const CHANNELS: Speaker[] = ["me", "others"];
const MAX_CHUNK_BYTES = 64 * 1024;
// Provider errors that retrying cannot fix (bad key, no quota...). Anything else is retried after a pause.
const PERMANENT_STT_ERRORS = new Set(["auth_error", "quota_exceeded", "unaccepted_terms", "invalid_request"]);
const STT_RETRY_MS = 3000;
const PING_MS = 25_000;

declare module "fastify" {
  interface FastifyInstance {
    live: {
      send(meetingId: string, event: LiveEvent): boolean;
      /** Closes the open socket of a meeting, if any. */
      close(meetingId: string, code: number, reason: string): boolean;
      /** Ends live meetings that have had no socket for the grace period. `nowMs` is injectable for tests. */
      sweep(nowMs?: number): Promise<void>;
    };
  }
}

export async function registerLive(
  app: FastifyInstance,
  deps: {
    stt: SttProvider;
    webOrigin: string;
    llm: Llm | null;
    autoStutter: boolean;
    /** Tell the voices on the "others" channel apart (needs a provider that can). */
    diarize: boolean;
    /** FEATURE_LIVE_TRANSLATION. */
    liveTranslation: boolean;
    translationLimits?: Partial<MeterLimits>;
    graceMs: number;
    tokens: WsTokens;
    /** Ping interval; a socket that has not answered the previous ping by the next one is closed. */
    pingMs?: number;
  },
) {
  const { default: websocket } = await import("@fastify/websocket");
  await app.register(websocket, { options: { maxPayload: MAX_CHUNK_BYTES + 1 } });

  const sockets = new Map<string, WebSocket>();
  const sendTo = (ws: WebSocket, event: LiveEvent) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(event));
  };

  // Translation stays on, and keeps its count, when the socket is lost and comes back.
  const rooms = new Map<string, Room>();
  const roomOf = async (meetingId: string): Promise<Room> => {
    const before =
      rooms.has(meetingId) || !deps.llm || !deps.liveTranslation
        ? undefined
        : await readUsage(app.db, meetingId).catch((err: unknown) => {
            app.log.error({ err: (err as Error).name, meetingId }, "live: could not read usage");
            return undefined; // a meeting matters more than its count
          });
    let room = rooms.get(meetingId);
    if (!room)
      rooms.set(meetingId, (room = { translation: TRANSLATION_OFF, meter: createMeter({ limits: deps.translationLimits, before }) }));
    return room;
  };
  const keepUsage = (meetingId: string, meter: Meter) =>
    saveUsage(app.db, meetingId, meter).catch((err: unknown) =>
      app.log.warn({ err: (err as Error).name, meetingId }, "live: could not save usage"),
    );
  /** The meeting is over: last count, and how translation went. */
  const closeRoom = async (meetingId: string) => {
    const room = rooms.get(meetingId);
    if (!room) return;
    rooms.delete(meetingId);
    room.meter.pause();
    await room.meter.idle();
    await keepUsage(meetingId, room.meter);
    const report = room.meter.report();
    if (report.calls) app.log.info({ meetingId, ...report }, "translation usage");
  };
  const usageTimer = setInterval(() => rooms.forEach((room, id) => void keepUsage(id, room.meter)), SAVE_USAGE_MS);
  usageTimer.unref();
  // Before onClose: the database may be closed there.
  app.addHook("preClose", async () => {
    clearInterval(usageTimer);
    await Promise.all([...rooms].map(([id, room]) => keepUsage(id, room.meter)));
  });

  // A meeting with no socket (tab closed, network gone, server restarted) gets a grace period to come
  // back; after that it is ended and summarized like a normal end. Times are kept in memory: after a
  // restart the clock starts again, which only gives people a little more time to reconnect.
  const orphans = new Map<string, number>();
  let sweeping = false;
  const sweep = async (nowMs = Date.now()) => {
    if (sweeping) return;
    sweeping = true;
    const known = [...rooms.keys()]; // before the query, so a meeting started meanwhile is not forgotten
    try {
      const live = await app.db.select({ id: meetings.id, userId: meetings.userId }).from(meetings).where(eq(meetings.status, "live"));
      const liveIds = new Set(live.map((m) => m.id));
      for (const id of orphans.keys()) if (!liveIds.has(id)) orphans.delete(id);
      for (const id of known) if (!liveIds.has(id)) void closeRoom(id);
      for (const m of live) {
        if (sockets.has(m.id)) {
          orphans.delete(m.id);
          continue;
        }
        const since = orphans.get(m.id) ?? nowMs;
        orphans.set(m.id, since);
        if (nowMs - since < deps.graceMs) continue;
        orphans.delete(m.id);
        const r = await endLiveMeeting(app.db, m.userId, m.id);
        if (r.ok) {
          app.jobs.enqueue(m.id);
          app.log.info({ meetingId: m.id }, "live: ended after the grace period without a connection");
        }
      }
    } catch (err) {
      app.log.error({ err: (err as Error).name }, "live: sweep failed");
    } finally {
      sweeping = false;
    }
  };
  const timer = setInterval(() => void sweep(), Math.min(15_000, Math.max(1000, deps.graceMs / 4)));
  timer.unref();
  app.addHook("onReady", async () => void sweep()); // meetings left live by a restart start their grace period now
  app.addHook("onClose", async () => clearInterval(timer));

  app.decorate("live", {
    send(meetingId: string, event: LiveEvent) {
      const ws = sockets.get(meetingId);
      if (!ws) return false;
      sendTo(ws, event);
      return true;
    },
    close(meetingId: string, code: number, reason: string) {
      const ws = sockets.get(meetingId);
      if (!ws) return false;
      ws.close(code, reason);
      return true;
    },
    sweep,
  });

  const idParam = z.object({ id: z.uuid() });

  app.get(
    "/ws/meetings/:id",
    {
      websocket: true,
      preValidation: async (req, reply) => {
        // A cookie-authenticated socket must come from our own page, or any site could open it for the user.
        if (req.headers.origin !== deps.webOrigin) return reply.code(403).send({ error: "forbidden_origin" });
        // A one-time ticket (production: the cookie does not reach this host) wins over the cookie.
        const { token } = req.query as { token?: unknown };
        if (token !== undefined) {
          const params = idParam.safeParse(req.params);
          const uid = typeof token === "string" && params.success ? deps.tokens.consume(token, params.data.id) : null;
          const [row] = uid ? await app.db.select().from(users).where(eq(users.id, uid)) : [];
          if (!row) return reply.code(401).send({ error: "unauthorized" });
          req.user = toAuthUser(row);
        }
        if (!req.user) return reply.code(401).send({ error: "unauthorized" });
      },
    },
    async (socket, req) => {
      const params = idParam.safeParse(req.params);
      const user = req.user!;
      if (!params.success) return socket.close(4404, "not_found");
      const [meeting] = await app.db
        .select()
        .from(meetings)
        .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, user.id)));
      if (!meeting) return socket.close(4404, "not_found");
      if (meeting.status !== "live") return socket.close(4409, "not_live");

      sockets.get(meeting.id)?.close(4409, "replaced");
      sockets.set(meeting.id, socket);
      orphans.delete(meeting.id);

      // Glosses are written in the person's native language (#55). Read once per socket.
      const [owner] = await app.db.select({ nativeLang: users.nativeLang }).from(users).where(eq(users.id, user.id));
      const nativeLang = owner?.nativeLang ?? "pt";

      const streams: Partial<Record<Speaker, Promise<SttStream | null>>> = {};
      const utteranceStart: Partial<Record<Speaker, number>> = {};
      const elapsed = () => Date.now() - meeting.startedAt.getTime();
      let ended = false;

      // ---- hints: the sentence in progress on the "me" channel, the last minute of talk, one call at a time
      const recent: Array<ContextLine & { endMs: number }> = [];
      // After a reconnect the last minute of talk is still in the database: hints keep their context.
      const rows = await app.db
        .select({ speaker: segments.speaker, text: segments.text, endMs: segments.endMs })
        .from(segments)
        .where(and(eq(segments.meetingId, meeting.id), gte(segments.endMs, Math.max(0, elapsed() - 60_000))))
        .orderBy(asc(segments.startMs));
      recent.push(...rows.slice(-60));
      const stuck = { partial: "", changedAtMs: 0, version: 0, firedVersion: -1 };
      let hintInFlight = false;

      const runHint = async (trigger: "auto" | "manual") => {
        if (hintInFlight) return;
        if (!deps.llm) return void sendTo(socket, { type: "error", code: "hints_unavailable" });
        const partial = stuck.partial.trim();
        if (trigger === "manual" ? recent.length === 0 && !partial : !partial) return;
        hintInFlight = true;
        const t0 = Date.now();
        const atMs = elapsed();
        sendTo(socket, { type: "hint.started", trigger });
        try {
          const cutoff = atMs - 60_000;
          const lines = recent.filter((l) => l.endMs >= cutoff);
          const { suggestions, context } = await requestHint(deps.llm, { lines, partial, lang: meeting.meetingLang, nativeLang });
          let hintId: string | null = null;
          if (suggestions.length) {
            const [row] = await app.db
              .insert(hints)
              .values({ meetingId: meeting.id, triggerType: trigger, contextSnapshot: context, suggestionsJson: suggestions, atMs })
              .returning({ id: hints.id });
            hintId = row!.id;
          }
          app.log.info({ meetingId: meeting.id, trigger, ms: Date.now() - t0, suggestions: suggestions.length }, "hint");
          sendTo(socket, { type: "hint.result", hint: hintId ? { id: hintId, trigger, atMs, suggestions } : null, trigger });
        } catch (err) {
          app.log.warn(
            { meetingId: meeting.id, trigger, ms: Date.now() - t0, code: (err as { code?: string }).code ?? (err as Error).name },
            "hint failed",
          );
          sendTo(socket, { type: "error", code: "hint_failed" });
        } finally {
          hintInFlight = false;
        }
      };

      const watcher = setInterval(() => {
        if (!deps.autoStutter || stuck.firedVersion === stuck.version) return;
        if (detectStutter({ partial: stuck.partial, changedAtMs: stuck.changedAtMs }, Date.now())) {
          stuck.firedVersion = stuck.version;
          void runHint("auto");
        }
      }, 200);

      // ---- who is talking. The speech service names voices per session ("speaker_0"...), and a new session
      // (reconnect, time limit) may name a returning voice differently, so each (session, name) gets a
      // meeting-wide number and numbers are never reused.
      const [topRow] = await app.db
        .select({ top: max(segments.speakerIdx) })
        .from(segments)
        .where(eq(segments.meetingId, meeting.id));
      let nextVoice = (topRow?.top ?? -1) + 1;
      let sttSessions = 0;
      const voices = new Map<string, number>();
      const voiceOf = (speaker: Speaker, session: number, id: SttSpeakerId | null | undefined): number | null => {
        if (speaker === "me" || id === null) return null;
        if (id === undefined) return 0; // not separating voices: the other people are one voice
        const key = `${session}:${id}`;
        let n = voices.get(key);
        if (n === undefined) voices.set(key, (n = nextVoice++));
        return n;
      };
      const mergeVoices = (session: number, from: SttSpeakerId, to: SttSpeakerId) => {
        const f = voices.get(`${session}:${from}`);
        const t = voices.get(`${session}:${to}`);
        if (f === undefined || f === t) return; // the earlier name was never shown
        if (t === undefined) return void voices.set(`${session}:${to}`, f);
        for (const [k, v] of voices) if (v === f) voices.set(k, t);
        void app.db
          .update(segments)
          .set({ speakerIdx: t })
          .where(and(eq(segments.meetingId, meeting.id), eq(segments.speakerIdx, f)))
          .catch((err: unknown) => app.log.error({ err: (err as Error).name, meetingId: meeting.id }, "live: could not merge voices"));
        sendTo(socket, { type: "speaker.merged", from: `others:${f}`, to: `others:${t}` });
      };

      // An utterance is what one channel says between two confirmations. Voices confirmed together
      // share it; the next partial starts a new one. The tag keeps ids unique across reconnects.
      const connTag = Date.now().toString(36).slice(-4);
      let utteranceSeq = 0;
      const utter: Partial<Record<Speaker, { id: string; closed: boolean }>> = {};
      const utteranceFor = (speaker: Speaker, kind: "partial" | "final") => {
        let u = utter[speaker];
        if (!u || (kind === "partial" && u.closed)) u = utter[speaker] = { id: `${connTag}${++utteranceSeq}`, closed: false };
        if (kind === "final") u.closed = true;
        return u.id;
      };

      // ---- live translation (#94)
      let translator: Translator | null = null;
      const room = await roomOf(meeting.id);
      const { meter } = room;
      const setTranslation = (state: TranslationState) => {
        room.translation = state;
        if (state.on) meter.run();
        else meter.pause();
        sendTo(socket, { type: "translation.state", ...state });
      };
      // Tells the person when drafts are held back, and when they are over it.
      let limitTold: string | null = null;
      const mayDraft = () => {
        const limit = meter.limit();
        if (limit !== limitTold) {
          limitTold = limit;
          if (limit) {
            app.log.info({ meetingId: meeting.id, limit }, "translation limit");
            sendTo(socket, { type: "error", code: "translation_limit", reason: limit });
          } else sendTo(socket, { type: "translation.state", ...room.translation });
        }
        return !limit;
      };
      const openTranslator = (llm: Llm) =>
        createTranslator({
          llm,
          meter: { ...meter, mayDraft },
          on: {
            draft: (d) => sendTo(socket, { type: "translation.partial", ...d }),
            timing: (x) => {
              if (x.kind === "draft") meter.draftLatency(x.waitedMs + x.firstMs);
              app.log[x.kind === "final" ? "info" : "debug"]({ meetingId: meeting.id, ...x }, "translation");
            },
            lineReady: (x) => {
              meter.lineLatency(x.ms);
              meter.translated(x.chars);
            },
            draftFailed: (x) => app.log.warn({ meetingId: meeting.id, ...x }, "translation draft failed"),
          },
        });
      /** What to translate from and to for this speaker, or null when the direction leaves them out. */
      const route = (speaker: Speaker) => {
        const { direction } = room.translation;
        if (direction !== "both" && (direction === "me_to_meeting") !== (speaker === "me")) return null;
        return speaker === "me"
          ? { from: nativeLang, to: meeting.meetingLang, direction: "me_to_meeting" as const }
          : { from: meeting.meetingLang, to: nativeLang, direction: "others_to_native" as const };
      };
      const startTranslation = (direction: Direction) => {
        const reason = !deps.llm
          ? "no_llm"
          : !deps.liveTranslation
            ? "disabled"
            : nativeLang === meeting.meetingLang
              ? "same_language"
              : meter.outOfTime()
                ? "time_limit"
                : null;
        if (reason) return void sendTo(socket, { type: "error", code: "translation_unavailable", reason });
        if (!translator || room.translation.direction !== direction) {
          translator?.stopDrafts(); // what was already confirmed still finishes
          translator = openTranslator(deps.llm!);
        }
        limitTold = null; // switching on clears the notice in the client
        setTranslation({ on: true, direction });
      };
      const stopTranslation = () => {
        translator?.stop();
        translator = null;
        setTranslation({ ...room.translation, on: false });
      };
      const endTranslationTime = () => {
        translator?.stopDrafts(); // what was already confirmed still finishes
        translator = null;
        setTranslation({ ...room.translation, on: false });
        app.log.info({ meetingId: meeting.id, limit: "time" }, "translation limit");
        sendTo(socket, { type: "error", code: "translation_unavailable", reason: "time_limit" });
      };
      const translateSegment = async (s: {
        id: string;
        speaker: Speaker;
        speakerKey: string | null;
        utterance: string;
        text: string;
        startMs: number;
      }) => {
        const way = route(s.speaker);
        if (!translator || !way) return;
        const { utterance, speakerKey } = s;
        try {
          const text = await translator.final({ utterance, speakerKey, text: s.text, from: way.from, to: way.to });
          if (!text) return; // switched off meanwhile, or nothing but hesitation
          const [row] = await app.db
            .insert(translations)
            .values({
              meetingId: meeting.id,
              sourceSegmentId: s.id,
              sourceText: s.text,
              translatedText: text,
              direction: way.direction,
              atMs: s.startMs,
            })
            .returning({ id: translations.id });
          sendTo(socket, { type: "translation.final", id: row!.id, segmentId: s.id, utterance, speakerKey, text });
        } catch (err) {
          app.log.warn(
            { meetingId: meeting.id, segmentId: s.id, code: (err as { code?: string }).code ?? (err as Error).name },
            "translation failed",
          );
          sendTo(socket, { type: "error", code: "translation_failed", segmentId: s.id, utterance });
        }
      };
      if (deps.llm && room.translation.on && sockets.get(meeting.id) === socket) {
        translator = openTranslator(deps.llm);
        meter.run();
      }
      const timeCheck = setInterval(() => {
        if (translator && meter.outOfTime()) endTranslationTime();
      }, 1000);

      const lastPartial: Partial<Record<Speaker, { text: string; session: number; voice: SttSpeakerId | null | undefined }>> = {};
      const saveFinal = (speaker: Speaker, text: string, voice: number | null) => {
        lastPartial[speaker] = undefined;
        const utterance = utteranceFor(speaker, "final");
        translator?.confirm(utterance);
        const endMs = elapsed();
        recent.push({ speaker, text, endMs });
        if (recent.length > 60) recent.shift();
        if (speaker === "me") Object.assign(stuck, { partial: "", version: stuck.version + 1 });
        const startMs = Math.min(utteranceStart[speaker] ?? endMs, endMs);
        utteranceStart[speaker] = undefined;
        void app.db
          .insert(segments)
          .values({ meetingId: meeting.id, speaker, speakerIdx: voice, text, lang: meeting.meetingLang, startMs, endMs })
          .returning({ id: segments.id })
          .then(([row]) => {
            const segment = { id: row!.id, speaker, speakerKey: speakerKey(speaker, voice), utterance, text, startMs, endMs };
            sendTo(socket, { type: "segment.final", segment });
            void translateSegment(segment);
          })
          .catch((err: unknown) => {
            app.log.error({ err: (err as Error).name, meetingId: meeting.id }, "live: could not save segment");
            sendTo(socket, { type: "error", code: "segment_not_saved" });
          });
      };

      const sttDown: Partial<Record<Speaker, { until: number }>> = {};
      const openStream = (speaker: Speaker): Promise<SttStream | null> => {
        // A failed channel stays down (forever for a bad key, a few seconds otherwise) instead of
        // reconnecting on every 100 ms audio frame.
        const down = sttDown[speaker];
        if (down && Date.now() < down.until) return Promise.resolve(null);
        return (streams[speaker] ??= (() => {
          const session = ++sttSessions;
          return deps.stt
            .open(
              { lang: meeting.meetingLang, diarize: deps.diarize && speaker === "others" },
              {
                onPartial(text, id) {
                  utteranceStart[speaker] ??= elapsed();
                  lastPartial[speaker] = { text, session, voice: id };
                  if (speaker === "me" && text !== stuck.partial)
                    Object.assign(stuck, { partial: text, changedAtMs: Date.now(), version: stuck.version + 1 });
                  const said = {
                    speakerKey: speakerKey(speaker, voiceOf(speaker, session, id)),
                    utterance: utteranceFor(speaker, "partial"),
                    text,
                  };
                  sendTo(socket, { type: "segment.partial", speaker, ...said });
                  const way = translator && route(speaker);
                  if (way) translator?.partial({ ...said, from: way.from, to: way.to });
                },
                onFinal: (text, id) => saveFinal(speaker, text, voiceOf(speaker, session, id)),
                onSpeakersMerged: (from, to) => mergeVoices(session, from, to),
                onError(reason) {
                  streams[speaker] = undefined;
                  if (reason === "session_time_limit_exceeded") {
                    // The provider caps session length. Keep what was being said and reopen on the next audio frame.
                    const unfinished = lastPartial[speaker];
                    if (unfinished) saveFinal(speaker, unfinished.text, voiceOf(speaker, unfinished.session, unfinished.voice));
                    return;
                  }
                  app.log.warn({ meetingId: meeting.id, speaker, reason }, "live: stt failed");
                  sttDown[speaker] = { until: PERMANENT_STT_ERRORS.has(reason) ? Infinity : Date.now() + STT_RETRY_MS };
                  sendTo(socket, { type: "error", code: `stt_${reason}` });
                },
              },
            )
            .catch(() => {
              streams[speaker] = undefined;
              sttDown[speaker] = { until: Date.now() + STT_RETRY_MS };
              sendTo(socket, { type: "error", code: "stt_unavailable" });
              return null;
            });
        })());
      };

      const closeStreams = async () => {
        for (const p of Object.values(streams)) (await p)?.close();
      };

      socket.on("message", (data: Buffer, isBinary: boolean) => {
        if (ended) return;
        if (isBinary) {
          const channel = CHANNELS[data[0] ?? -1];
          if (!channel || data.length < 3) return;
          void openStream(channel).then((s) => s?.send(data.subarray(1)));
          return;
        }
        let msg: { type?: string };
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return;
        }
        const m = msg as { type?: string; hintId?: unknown; direction?: unknown };
        if (m.type === "translation.start") startTranslation(DIRECTIONS.find((d) => d === m.direction) ?? "others_to_native");
        if (m.type === "translation.stop") stopTranslation();
        if (m.type === "hint.request") void runHint("manual");
        if (m.type === "hint.accept" && typeof m.hintId === "string" && z.uuid().safeParse(m.hintId).success) {
          void app.db
            .update(hints)
            .set({ accepted: true })
            .where(and(eq(hints.id, m.hintId), eq(hints.meetingId, meeting.id)))
            .catch(() => {});
        }
        if (msg.type === "meeting.end") {
          ended = true;
          translator?.stopDrafts(); // what is confirmed from here on is still translated, for the report
          void (async () => {
            await closeStreams();
            // Let the finals that the providers flush on close reach the database before the summary job reads it.
            await new Promise((r) => setTimeout(r, 1500));
            const r = await endLiveMeeting(app.db, user.id, meeting.id);
            if (r.ok) app.jobs.enqueue(meeting.id);
            void closeRoom(meeting.id);
            sendTo(socket, r.ok ? { type: "meeting.ended", status: r.meeting.status } : { type: "error", code: r.reason });
            socket.close(1000, "ended");
          })();
        }
      });

      // Proxies drop idle sockets, and a vanished client never sends a close frame: ping, and give up
      // on a socket that did not answer the previous ping.
      let alive = true;
      socket.on("pong", () => (alive = true));
      const pinger = setInterval(() => {
        if (!alive) return void socket.terminate();
        alive = false;
        socket.ping();
      }, deps.pingMs ?? PING_MS);

      const onClose = () => {
        clearInterval(watcher);
        clearInterval(timeCheck);
        clearInterval(pinger);
        translator?.stopDrafts();
        if (sockets.get(meeting.id) === socket) {
          sockets.delete(meeting.id);
          meter.pause();
          // Closed without meeting.end: the grace period for coming back starts now.
          if (!ended) orphans.set(meeting.id, Date.now());
        }
        void closeStreams();
      };
      // It may have closed while this was still reading from the database.
      if (socket.readyState === socket.CLOSED) return onClose();
      socket.on("close", onClose);

      sendTo(socket, {
        type: "ready",
        meetingId: meeting.id,
        elapsedMs: elapsed(),
        lang: meeting.meetingLang,
        translation: room.translation,
        diarization: deps.diarize,
      });
    },
  );
}
