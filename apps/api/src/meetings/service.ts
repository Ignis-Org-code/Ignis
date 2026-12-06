import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { meetings } from "../db/schema.js";

export type EndResult = { ok: true; meeting: typeof meetings.$inferSelect } | { ok: false; reason: "not_found" | "not_live" };

/** Ends a live meeting: stores the duration and moves it to "processing". Shared by REST and the live socket. */
export async function endLiveMeeting(db: Db, userId: string, meetingId: string): Promise<EndResult> {
  const [current] = await db
    .select()
    .from(meetings)
    .where(and(eq(meetings.id, meetingId), eq(meetings.userId, userId)));
  if (!current) return { ok: false, reason: "not_found" };
  if (current.status !== "live") return { ok: false, reason: "not_live" };

  const endedAt = new Date();
  const [m] = await db
    .update(meetings)
    .set({
      status: "processing",
      endedAt,
      durationS: Math.max(0, Math.round((endedAt.getTime() - current.startedAt.getTime()) / 1000)),
    })
    // Only a still-live row is updated, so two concurrent ends cannot both win.
    .where(and(eq(meetings.id, current.id), eq(meetings.status, "live")))
    .returning();
  return m ? { ok: true, meeting: m } : { ok: false, reason: "not_live" };
}
