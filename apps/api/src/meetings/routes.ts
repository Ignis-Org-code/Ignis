import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { hints, improvements, meetings, segments, summaries, translations } from "../db/schema.js";

const createBody = z.object({
  // RF-10: capture never starts without explicit consent. Only the literal `true` passes.
  consent: z.literal(true, { error: "consent must be true" }),
  title: z.string().trim().min(1).max(200).optional(),
  meetingLang: z.enum(["en", "pt"]).default("en"),
});

const idParam = z.object({ id: z.uuid() });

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
      .values({ userId: req.user!.id, title: body.data.title ?? null, meetingLang: body.data.meetingLang, startedAt: now, consentAt: now })
      .returning();
    return reply.code(201).send({ meeting: m });
  });

  app.get("/meetings", auth, async (req) => {
    const rows = await app.db
      .select({
        id: meetings.id,
        title: meetings.title,
        status: meetings.status,
        meetingLang: meetings.meetingLang,
        startedAt: meetings.startedAt,
        endedAt: meetings.endedAt,
        durationS: meetings.durationS,
        hintCount: count(hints.id),
      })
      .from(meetings)
      .leftJoin(hints, eq(hints.meetingId, meetings.id))
      .where(eq(meetings.userId, req.user!.id))
      .groupBy(meetings.id)
      .orderBy(desc(meetings.startedAt));
    return { meetings: rows };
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
    return { meeting, segments: segs, hints: hintsOut, translations: trans, summary: summary ?? null, improvements: impr };
  });

  /** Ends a live meeting: stores the duration and moves it to "processing" (the summary job picks it up from there, E5-1). */
  app.post("/meetings/:id/end", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const [current] = await app.db
      .select()
      .from(meetings)
      .where(and(eq(meetings.id, params.data.id), eq(meetings.userId, req.user!.id)));
    if (!current) return reply.code(404).send({ error: "not_found" });
    if (current.status !== "live") return reply.code(409).send({ error: "not_live", status: current.status });

    const endedAt = new Date();
    const [m] = await app.db
      .update(meetings)
      .set({ status: "processing", endedAt, durationS: Math.max(0, Math.round((endedAt.getTime() - current.startedAt.getTime()) / 1000)) })
      // Guard against a concurrent end: only a still-live row is updated.
      .where(and(eq(meetings.id, current.id), eq(meetings.status, "live")))
      .returning();
    if (!m) return reply.code(409).send({ error: "not_live" });
    return { meeting: m };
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
    return reply.code(204).send();
  });
}
