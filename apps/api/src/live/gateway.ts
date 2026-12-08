import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { and, asc, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { requestHint, type ContextLine } from "../ai/hints.js";
import { detectStutter } from "../ai/stutter.js";
import { hints, meetings, segments, users } from "../db/schema.js";
import type { Llm } from "../llm/client.js";
import { toAuthUser } from "../auth/routes.js";
import { bindUser } from "../logging.js";
import { endLiveMeeting } from "../meetings/service.js";
import type { WsTokens } from "./ws-token.js";
import type { SttProvider, SttStream } from "../stt/types.js";

// Live socket for one meeting: GET /ws/meetings/:id (cookie session, same origin as the web app).
//
// Client -> server
//   binary  [channel byte: 0 = me, 1 = others][PCM s16le mono 16 kHz]   (the doc's `audio.chunk`)
//   text    {"type":"meeting.end"}
// Server -> client (JSON text)
//   ready, segment.partial, segment.final, meeting.ended, error
//
// Transcript text is never logged: it is the user's private speech.

export type LiveEvent =
  | { type: "ready"; meetingId: string; elapsedMs: number; lang: "en" | "pt" }
  | { type: "segment.partial"; speaker: Speaker; text: string }
  | { type: "segment.final"; segment: { id: string; speaker: Speaker; text: string; startMs: number; endMs: number } }
  | { type: "meeting.ended"; status: string }
  | { type: "error"; code: string }
  | { type: string; [k: string]: unknown };

type Speaker = "me" | "others";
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

  // A meeting with no socket (tab closed, network gone, server restarted) gets a grace period to come
  // back; after that it is ended and summarized like a normal end. Times are kept in memory: after a
  // restart the clock starts again, which only gives people a little more time to reconnect.
  const orphans = new Map<string, number>();
  let sweeping = false;
  const sweep = async (nowMs = Date.now()) => {
    if (sweeping) return;
    sweeping = true;
    try {
      const live = await app.db.select({ id: meetings.id, userId: meetings.userId }).from(meetings).where(eq(meetings.status, "live"));
      const liveIds = new Set(live.map((m) => m.id));
      for (const id of orphans.keys()) if (!liveIds.has(id)) orphans.delete(id);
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
        if (req.headers.origin !== deps.webOrigin) {
          req.log.warn({ event: "live.rejected", reason: "forbidden_origin", origin: req.headers.origin }, "socket rejected");
          return reply.code(403).send({ error: "forbidden_origin" });
        }
        // A one-time ticket (production: the cookie does not reach this host) wins over the cookie.
        const { token } = req.query as { token?: unknown };
        if (token !== undefined) {
          const params = idParam.safeParse(req.params);
          const uid = typeof token === "string" && params.success ? deps.tokens.consume(token, params.data.id) : null;
          const [row] = uid ? await app.db.select().from(users).where(eq(users.id, uid)) : [];
          if (!row) {
            req.log.warn({ event: "live.rejected", reason: "bad_ticket" }, "socket rejected");
            return reply.code(401).send({ error: "unauthorized" });
          }
          req.user = toAuthUser(row);
          bindUser(req, reply, row.id);
        }
        if (!req.user) {
          req.log.warn({ event: "live.rejected", reason: "no_session" }, "socket rejected");
          return reply.code(401).send({ error: "unauthorized" });
        }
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

      const lastPartial: Partial<Record<Speaker, string>> = {};
      const saveFinal = (speaker: Speaker, text: string) => {
        lastPartial[speaker] = undefined;
        const endMs = elapsed();
        recent.push({ speaker, text, endMs });
        if (recent.length > 60) recent.shift();
        if (speaker === "me") Object.assign(stuck, { partial: "", version: stuck.version + 1 });
        const startMs = Math.min(utteranceStart[speaker] ?? endMs, endMs);
        utteranceStart[speaker] = undefined;
        void app.db
          .insert(segments)
          .values({ meetingId: meeting.id, speaker, text, lang: meeting.meetingLang, startMs, endMs })
          .returning({ id: segments.id })
          .then(([row]) => sendTo(socket, { type: "segment.final", segment: { id: row!.id, speaker, text, startMs, endMs } }))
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
        return (streams[speaker] ??= deps.stt
          .open(
            { lang: meeting.meetingLang },
            {
              onPartial(text) {
                utteranceStart[speaker] ??= elapsed();
                lastPartial[speaker] = text;
                if (speaker === "me" && text !== stuck.partial)
                  Object.assign(stuck, { partial: text, changedAtMs: Date.now(), version: stuck.version + 1 });
                sendTo(socket, { type: "segment.partial", speaker, text });
              },
              onFinal: (text) => saveFinal(speaker, text),
              onError(reason) {
                streams[speaker] = undefined;
                if (reason === "session_time_limit_exceeded") {
                  // The provider caps session length. Keep what was being said and reopen on the next audio frame.
                  const unfinished = lastPartial[speaker];
                  if (unfinished) saveFinal(speaker, unfinished);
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
          }));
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
        const m = msg as { type?: string; hintId?: unknown };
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
          void (async () => {
            await closeStreams();
            // Let the finals that the providers flush on close reach the database before the summary job reads it.
            await new Promise((r) => setTimeout(r, 1500));
            const r = await endLiveMeeting(app.db, user.id, meeting.id);
            if (r.ok) app.jobs.enqueue(meeting.id);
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

      socket.on("close", (code: number) => {
        req.log.info({ event: "live.disconnected", meetingId: meeting.id, code, ended }, "socket closed");
        clearInterval(watcher);
        clearInterval(pinger);
        if (sockets.get(meeting.id) === socket) {
          sockets.delete(meeting.id);
          // Closed without meeting.end: the grace period for coming back starts now.
          if (!ended) orphans.set(meeting.id, Date.now());
        }
        void closeStreams();
      });

      req.log.info({ event: "live.connected", meetingId: meeting.id }, "socket connected");
      sendTo(socket, { type: "ready", meetingId: meeting.id, elapsedMs: elapsed(), lang: meeting.meetingLang });
    },
  );
}
