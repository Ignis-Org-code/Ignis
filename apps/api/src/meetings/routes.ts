import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { endLiveMeeting } from "./service.js";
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

  app.post("/meetings/:id/end", auth, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const r = await endLiveMeeting(app.db, req.user!.id, params.data.id);
    if (r.ok) {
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
    app.live.close(params.data.id, 4410, "deleted");
    return reply.code(204).send();
  });
}
