import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { endLiveMeeting } from "./service.js";
import { hints, improvements, meetings, meetingStatus, segments, summaries, translations } from "../db/schema.js";

const createBody = z.object({
  // RF-10: capture never starts without explicit consent. Only the literal `true` passes.
  consent: z.literal(true, { error: "consent must be true" }),
  title: z.string().trim().min(1).max(200).optional(),
  /** Defaults to the person's target language (#55). */
  meetingLang: z.enum(["en", "pt"]).optional(),
});

const idParam = z.object({ id: z.uuid() });

const MAX_PAGE = 100;
const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(20),
  before: z.string().min(1).max(200).optional(),
  status: z
    .string()
    .transform((v) => v.split(",").map((s) => s.trim()))
    .pipe(z.array(z.enum(meetingStatus.enumValues)).min(1))
    .optional(),
});

// The cursor is the (startedAt, id) of the last row of the previous page, base64url-encoded.
const encodeCursor = (startedAt: Date, id: string) => Buffer.from(`${startedAt.toISOString()}|${id}`).toString("base64url");
function decodeCursor(raw: string): { startedAt: Date; id: string } | null {
  const [iso, id] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  const startedAt = new Date(iso ?? "");
  return iso && id && z.uuid().safeParse(id).success && !Number.isNaN(startedAt.getTime()) ? { startedAt, id } : null;
}

/**
 * Every query filters by the signed-in user's id, so someone else's meeting looks exactly like one
 * that does not exist (404), never 403.
 */
export function registerMeetings(app: FastifyInstance) {
  const auth = { preHandler: app.requireAuth };

  app.post("/meetings", auth, async (req, reply) => {
    const body = createBody.safeParse(req.body);
    if (!body.success) {
      return reply.code(400).send({ error: "invalid_body", issues: body.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    }
    const now = new Date();
    const [m] = await app.db
      .insert(meetings)
      .values({
        userId: req.user!.id,
        title: body.data.title ?? null,
        meetingLang: body.data.meetingLang ?? req.user!.targetLang,
        startedAt: now,
        consentAt: now,
      })
      .returning();
    req.log.info({ event: "meeting.created", meetingId: m!.id, lang: m!.meetingLang }, "meeting created");
    return reply.code(201).send({ meeting: m });
  });

  app.get("/meetings", auth, async (req, reply) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success)
      return reply.code(400).send({ error: "invalid_query", issues: q.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    const cursor = q.data.before ? decodeCursor(q.data.before) : null;
    if (q.data.before && !cursor) return reply.code(400).send({ error: "invalid_query", issues: ["before: invalid cursor"] });

    const where = and(
      eq(meetings.userId, req.user!.id),
      q.data.status ? inArray(meetings.status, q.data.status) : undefined,
      cursor
        ? or(lt(meetings.startedAt, cursor.startedAt), and(eq(meetings.startedAt, cursor.startedAt), lt(meetings.id, cursor.id)))
        : undefined,
    );
    const rows = await app.db
      .select({
        id: meetings.id,
        title: meetings.title,
        status: meetings.status,
        meetingLang: meetings.meetingLang,
        startedAt: meetings.startedAt,
        endedAt: meetings.endedAt,
        durationS: meetings.durationS,
        hintCount: sql<number>`count(${hints.id})`.mapWith(Number),
        stutterCount: sql<number>`count(${hints.id}) filter (where ${hints.triggerType} = 'auto')`.mapWith(Number),
      })
      .from(meetings)
      .leftJoin(hints, eq(hints.meetingId, meetings.id))
      .where(where)
      .groupBy(meetings.id)
      .orderBy(desc(meetings.startedAt), desc(meetings.id))
      .limit(q.data.limit + 1);
    const page = rows.slice(0, q.data.limit);
    const last = page[page.length - 1];
    return { meetings: page, nextCursor: rows.length > q.data.limit && last ? encodeCursor(last.startedAt, last.id) : null };
  });

  /** One-time ticket to open the live socket (#59): short-lived, tied to this person and this meeting. */
  app.post("/meetings/:id/ws-token", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const [m] = await app.db
      .select({ status: meetings.status })
      .from(meetings)
      .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, req.user!.id)));
    if (!m) return reply.code(404).send({ error: "not_found" });
    if (m.status !== "live") return reply.code(409).send({ error: "not_live" });
    reply.header("cache-control", "no-store");
    return app.wsTokens.issue(req.user!.id, params.data.id);
  });

  app.get("/meetings/:id", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const [meeting] = await app.db
      .select()
      .from(meetings)
      .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, req.user!.id)));
    if (!meeting) return reply.code(404).send({ error: "not_found" });

    const [segs, hintRows, trans, [summary], impr] = await Promise.all([
      app.db.select().from(segments).where(eq(segments.meetingId, meeting.id)).orderBy(asc(segments.startMs)),
      app.db.select().from(hints).where(eq(hints.meetingId, meeting.id)).orderBy(asc(hints.atMs)),
      app.db.select().from(translations).where(eq(translations.meetingId, meeting.id)).orderBy(asc(translations.atMs)),
      app.db.select().from(summaries).where(eq(summaries.meetingId, meeting.id)),
      app.db.select().from(improvements).where(eq(improvements.meetingId, meeting.id)).orderBy(asc(improvements.priority)),
    ]);
    // contextSnapshot is the transcript text sent to the model: not part of the response.
    const hintsOut = hintRows.map(({ contextSnapshot: _ctx, ...h }) => h);
    // `metrics` stays null until the speech metrics job exists (#32); the web app already handles null.
    return { meeting, segments: segs, hints: hintsOut, translations: trans, summary: summary ?? null, improvements: impr, metrics: null };
  });

  app.post("/meetings/:id/end", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const r = await endLiveMeeting(app.db, req.user!.id, params.data.id);
    if (r.ok) {
      req.log.info({ event: "meeting.ended", meetingId: r.meeting.id, via: "http" }, "meeting ended");
      app.jobs.enqueue(r.meeting.id);
      return { meeting: r.meeting };
    }
    return r.reason === "not_found" ? reply.code(404).send({ error: "not_found" }) : reply.code(409).send({ error: "not_live" });
  });

  /** Re-queues a failed summary: the meeting goes back to "processing". */
  app.post("/meetings/:id/reprocess", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const [m] = await app.db
      .update(meetings)
      .set({ status: "processing" })
      .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, req.user!.id), eq(meetings.status, "failed")))
      .returning();
    if (m) {
      app.jobs.enqueue(m.id);
      return { meeting: m };
    }
    const [exists] = await app.db
      .select({ id: meetings.id })
      .from(meetings)
      .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, req.user!.id)));
    return exists ? reply.code(409).send({ error: "not_failed" }) : reply.code(404).send({ error: "not_found" });
  });

  /** LGPD: removes the meeting and, by cascade, its transcript, hints, translations, summary and improvements. */
  app.delete("/meetings/:id", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const deleted = await app.db
      .delete(meetings)
      .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, req.user!.id)))
      .returning({ id: meetings.id });
    if (deleted.length === 0) return reply.code(404).send({ error: "not_found" });
    // A socket still open for this meeting would keep sending audio to a meeting that no longer exists.
    req.log.info({ event: "meeting.deleted", meetingId: params.data.id }, "meeting deleted");
    app.live.close(params.data.id, 4410, "deleted");
    return reply.code(204).send();
  });
}
