import { and, asc, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { improvements, meetings, segments, summaries, users } from "../db/schema.js";
import type { Llm } from "../llm/client.js";
import { analyzeSpeech, summarize } from "./summary.js";

// In-process job queue for the post-meeting work (E5-1). Meetings left in "processing" by a restart
// are picked up again at boot (`recover`), so nothing is stranded.

export type Jobs = {
  /** Queues the summary + improvements for a meeting that is in "processing". */
  enqueue: (meetingId: string) => void;
  /** Re-queues every meeting still in "processing" (call once at boot). */
  recover: () => Promise<number>;
  /** Resolves when the queue is empty (tests and shutdown). */
  idle: () => Promise<void>;
};

export function createJobs(deps: { db: Db; llm: Llm | null; log: FastifyBaseLogger; concurrency?: number }): Jobs {
  const { db, llm, log } = deps;
  const limit = deps.concurrency ?? 2;
  const queue: string[] = [];
  const queued = new Set<string>();
  let running = 0;
  let waiters: Array<() => void> = [];

  const settle = () => {
    if (running === 0 && queue.length === 0) {
      waiters.forEach((w) => w());
      waiters = [];
    }
  };

  async function process(meetingId: string) {
    const [meeting] = await db
      .select()
      .from(meetings)
      .where(and(eq(meetings.id, meetingId), eq(meetings.status, "processing")));
    if (!meeting) return;
    const fail = async (reason: string) => {
      log.error({ meetingId, reason }, "summary job failed");
      await db.update(meetings).set({ status: "failed" }).where(eq(meetings.id, meetingId));
    };
    try {
      const lines = await db
        .select({ speaker: segments.speaker, text: segments.text })
        .from(segments)
        .where(and(eq(segments.meetingId, meetingId), eq(segments.isFinal, true)))
        .orderBy(asc(segments.startMs));

      if (lines.length === 0) {
        // Nothing was transcribed: no point paying for a model call.
        await db.transaction(async (tx) => {
          await tx.delete(summaries).where(eq(summaries.meetingId, meetingId));
          await tx.insert(summaries).values({
            meetingId,
            executiveSummary: "Nenhuma fala foi transcrita nesta reunião.",
            topicsJson: [],
            decisionsJson: [],
            nextStepsJson: [],
          });
          await tx.update(meetings).set({ status: "ready" }).where(eq(meetings.id, meetingId));
        });
        return;
      }
      if (!llm) return await fail("llm_unavailable");

      const [owner] = await db.select({ nativeLang: users.nativeLang }).from(users).where(eq(users.id, meeting.userId));
      const nativeLang = owner?.nativeLang ?? "pt";
      const [summary, analysis] = await Promise.all([
        summarize(llm, lines, meeting.meetingLang, nativeLang),
        analyzeSpeech(llm, lines, meeting.meetingLang, nativeLang),
      ]);
      await db.transaction(async (tx) => {
        // Reprocessing replaces the previous output instead of piling up.
        await tx.delete(summaries).where(eq(summaries.meetingId, meetingId));
        await tx.delete(improvements).where(eq(improvements.meetingId, meetingId));
        await tx.insert(summaries).values({
          meetingId,
          executiveSummary: summary.executive,
          topicsJson: summary.topics,
          decisionsJson: summary.decisions,
          nextStepsJson: summary.nextSteps,
        });
        if (analysis.length) {
          await tx.insert(improvements).values(
            analysis.map((i) => ({
              meetingId,
              dimension: i.dimension,
              category: i.category ?? null,
              whatYouSaid: i.whatYouSaid,
              betterVersion: i.dimension === "strength" ? null : (i.betterVersion ?? null),
              explanation: i.explanation,
              priority: i.priority,
            })),
          );
        }
        await tx.update(meetings).set({ status: "ready" }).where(eq(meetings.id, meetingId));
      });
    } catch (err) {
      // Error objects can carry request bodies: log only the class and our own code.
      await fail((err as { code?: string }).code ?? (err as Error).name).catch(() => {});
    }
  }

  function pump() {
    while (running < limit && queue.length > 0) {
      const id = queue.shift()!;
      running++;
      void process(id)
        .catch((err: unknown) => log.error({ meetingId: id, err: (err as Error).name }, "summary job crashed"))
        .finally(() => {
          running--;
          queued.delete(id);
          pump();
          settle();
        });
    }
  }

  return {
    enqueue(meetingId) {
      if (queued.has(meetingId)) return;
      queued.add(meetingId);
      queue.push(meetingId);
      pump();
    },
    async recover() {
      const rows = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.status, "processing"));
      rows.forEach((r) => this.enqueue(r.id));
      return rows.length;
    },
    idle: () => (running === 0 && queue.length === 0 ? Promise.resolve() : new Promise((r) => waiters.push(r))),
  };
}
