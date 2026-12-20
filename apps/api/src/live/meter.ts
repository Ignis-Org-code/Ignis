import { and, eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "../db/client.js";
import { usageEvents } from "../db/schema.js";
import type { LlmUsage } from "../llm/client.js";

// What live translation costs in one meeting, the limits on it, and how fast it was (#95).
// One meter per meeting, shared by its sockets. Numbers only: no text ever comes through here.

export type MeterLimits = {
  /** Calls in any 60 s. Over it, drafts stop for a minute and only whole sentences are translated. */
  callsPerMin: number;
  /** Calls in the whole meeting. Over it, only whole sentences until the end. */
  callsPerMeeting: number;
  /** Minutes with translation on. Over it, translation switches off and cannot be switched on again. */
  maxMinutes: number;
};
// Provisional. One person talking without a pause makes at most 75 calls a minute (one every 800 ms). To be set
// from a measured 10-minute meeting: docs/traducao-ao-vivo.md, section 9.
export const METER_DEFAULTS: MeterLimits = { callsPerMin: 90, callsPerMeeting: 5000, maxMinutes: 240 };

export type Counts = { calls: number; inputTokens: number; outputTokens: number; chars: number; seconds: number };
const ZERO: Counts = { calls: 0, inputTokens: 0, outputTokens: 0, chars: 0, seconds: 0 };
const KEYS = Object.keys(ZERO) as (keyof Counts)[];
const MINUTE = 60_000;

/** Nearest rank; null when nothing was measured. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

export type Meter = ReturnType<typeof createMeter>;

/** `before`: what the meeting had already used, so that a restart does not give it a fresh allowance. */
export function createMeter(opts: { limits?: Partial<MeterLimits>; before?: Counts } = {}) {
  const limits = { ...METER_DEFAULTS, ...opts.limits };
  const total: Counts = { ...ZERO, ...opts.before };
  let saved: Counts = { ...total };
  let onMs = total.seconds * 1000;
  let onSince: number | null = null;
  let recent: number[] = [];
  let slowUntil = 0;
  let source: { provider: string; model: string } | null = null;
  let active = 0;
  const waiting: (() => void)[] = [];
  const firstChar: number[] = [];
  const line: number[] = [];

  const timeOn = () => onMs + (onSince === null ? 0 : Date.now() - onSince);
  const counts = (): Counts => ({ ...total, seconds: Math.floor(timeOn() / 1000) });

  return {
    /** The clock of "minutes with translation on". Both are safe to repeat. */
    run() {
      onSince ??= Date.now();
    },
    pause() {
      onMs = timeOn();
      onSince = null;
    },
    outOfTime: () => timeOn() >= limits.maxMinutes * MINUTE,

    /** Why drafts are held back right now, or null. Whole sentences are always translated. */
    limit(): "per_meeting" | "per_minute" | null {
      const now = Date.now();
      if (total.calls >= limits.callsPerMeeting) return "per_meeting";
      recent = recent.filter((t) => t > now - MINUTE);
      // A whole minute of rest: otherwise drafts would flicker on and off at the edge of the limit.
      if (now >= slowUntil && recent.length >= limits.callsPerMin) slowUntil = now + MINUTE;
      return now < slowUntil ? "per_minute" : null;
    },

    callStarted() {
      active++;
      total.calls++;
      recent.push(Date.now());
    },
    callEnded() {
      if (--active === 0) waiting.splice(0).forEach((f) => f());
    },
    used(u: LlmUsage) {
      source = { provider: u.provider, model: u.model };
      total.inputTokens += u.inputTokens;
      total.outputTokens += u.outputTokens;
    },
    translated(chars: number) {
      total.chars += chars;
    },
    /** From words heard to the first character of their draft. */
    draftLatency: (ms: number) => void firstChar.push(ms),
    /** From a line confirmed to its translation ready. */
    lineLatency: (ms: number) => void line.push(ms),

    /** Resolves when no call is in flight, so that its tokens are counted. */
    idle: () => (active === 0 ? Promise.resolve() : new Promise<void>((r) => waiting.push(r))),

    counts,
    /** What was used since the last time, to be saved. `undo` puts it back if saving failed. */
    take() {
      const now = counts();
      const before = saved;
      const delta = Object.fromEntries(KEYS.map((k) => [k, now[k] - before[k]])) as Counts;
      saved = now;
      return {
        delta: KEYS.some((k) => delta[k] > 0) ? { ...delta, provider: source?.provider, model: source?.model } : null,
        undo: () => void (saved = Object.fromEntries(KEYS.map((k) => [k, saved[k] - delta[k]])) as Counts),
      };
    },
    /** For the log when the meeting ends. */
    report: () => ({
      ...counts(),
      drafts: firstChar.length,
      firstCharP50: percentile(firstChar, 50),
      firstCharP95: percentile(firstChar, 95),
      lines: line.length,
      lineP50: percentile(line, 50),
      lineP95: percentile(line, 95),
    }),
  };
}

const ofTranslation = (meetingId: string) => and(eq(usageEvents.meetingId, meetingId), eq(usageEvents.feature, "translation"));

export async function readUsage(db: Db, meetingId: string): Promise<Counts> {
  const total = (c: AnyPgColumn) => sql<number>`coalesce(sum(${c}), 0)::int`;
  const [row] = await db
    .select({
      calls: total(usageEvents.calls),
      inputTokens: total(usageEvents.inputTokens),
      outputTokens: total(usageEvents.outputTokens),
      chars: total(usageEvents.chars),
      seconds: total(usageEvents.seconds),
    })
    .from(usageEvents)
    .where(ofTranslation(meetingId));
  return row ?? { ...ZERO };
}

/** Saves what was used since the last save. On failure it is kept for the next one, and the error is thrown. */
export async function saveUsage(db: Db, meetingId: string, meter: Meter): Promise<void> {
  const { delta, undo } = meter.take();
  if (!delta) return;
  try {
    await db.insert(usageEvents).values({ meetingId, kind: "llm", feature: "translation", ...delta });
  } catch (err) {
    undo();
    throw err;
  }
}
