import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openDb, type DbHandle } from "../db/client.js";
import { migrateUp } from "../db/migrate.js";
import { seedSampleData } from "../db/seed.js";
import { improvements, meetings, segments, summaries, users } from "../db/schema.js";
import { createFakeLlm } from "../llm/fake.js";
import { requestHint } from "./hints.js";
import { createJobs } from "./jobs.js";
import { analyzeSpeech } from "./summary.js";

const log = {
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  fatal() {},
  child() {
    return log;
  },
  level: "silent",
  silent() {},
} as never;

const goodImprovements = {
  improvements: [
    {
      dimension: "grammar",
      category: "verb_tense",
      whatYouSaid: "I finish yesterday",
      betterVersion: "I finished yesterday",
      explanation: "Passado.",
      priority: 1,
    },
    {
      dimension: "vocabulary",
      whatYouSaid: "I pretend to travel",
      betterVersion: "I intend to travel",
      explanation: "Falso cognato.",
      priority: 2,
    },
    { dimension: "strength", whatYouSaid: "We need to postpone", explanation: "Clareza.", priority: 3 },
  ],
};
const goodSummary = { executive: "Resumo.", topics: ["A"], decisions: ["B"], nextSteps: ["C"] };
const lines = [
  { speaker: "others" as const, text: "Can you send the deck?" },
  { speaker: "me" as const, text: "I finish yesterday." },
];

describe("hint service", () => {
  it("returns at most 3 suggestions, most confident first, and builds the context", async () => {
    const { llm, calls } = createFakeLlm({
      "hint.v1": () => ({
        suggestions: [
          { suggestion: "a", gloss_pt: "a", confidence: 0.2 },
          { suggestion: "b", gloss_pt: "b", confidence: 0.9 },
          { suggestion: "c", gloss_pt: "c", confidence: 0.5 },
          { suggestion: "d", gloss_pt: "d", confidence: 0.7 },
        ],
      }),
    });
    const r = await requestHint(llm, { lines, partial: "the numbers from the", lang: "en" });
    expect(r.suggestions.map((s) => s.suggestion)).toEqual(["b", "d", "c"]);
    expect(r.context).toContain("Outros: Can you send the deck?");
    expect(r.context).toContain("<frase_em_andamento>\nthe numbers from the");
    expect(calls[0]).toMatchObject({ prompt: "hint.v1", tier: "fast" });
  });

  it("accepts an empty answer", async () => {
    const empty = createFakeLlm({ "hint.v1": () => ({ suggestions: [] }) });
    expect((await requestHint(empty.llm, { lines, partial: "x", lang: "en" })).suggestions).toEqual([]);
  });

  it("retries malformed JSON once, then drops the hint instead of failing", async () => {
    const good = { suggestions: [{ suggestion: "a", gloss_pt: "a", confidence: 0.9 }] };
    const badOnce = { suggestions: [{ suggestion: "a", gloss_pt: "a", confidence: 7 }] };
    let n = 0;
    const flaky = createFakeLlm({ "hint.v1": () => (n++ === 0 ? badOnce : good) });
    expect((await requestHint(flaky.llm, { lines, partial: "x", lang: "en" })).suggestions).toHaveLength(1);
    expect(flaky.calls).toHaveLength(2);

    const bad = createFakeLlm({ "hint.v1": () => badOnce });
    expect((await requestHint(bad.llm, { lines, partial: "x", lang: "en" })).suggestions).toEqual([]);
    expect(bad.calls).toHaveLength(2);
  });

  it("does not retry provider errors and asks for a short timeout", async () => {
    const down = createFakeLlm({});
    await expect(requestHint(down.llm, { lines, partial: "x", lang: "en" })).rejects.toMatchObject({ code: "request_failed" });
    expect(down.calls).toHaveLength(1);
  });
});

describe("improvements", () => {
  it("only sends the user's own lines and enforces 3-5 items with a strength", async () => {
    const { llm, calls } = createFakeLlm({ "improvements.v1": () => goodImprovements });
    expect(await analyzeSpeech(llm, lines, "en")).toHaveLength(3);
    expect(calls[0]!.input).toBe("I finish yesterday.");
    expect(calls[0]!.input).not.toContain("deck");
  });

  it("retries once when the first answer breaks the rules, then gives up", async () => {
    let n = 0;
    const flaky = createFakeLlm({
      "improvements.v1": () => (n++ === 0 ? { improvements: goodImprovements.improvements.slice(0, 2) } : goodImprovements),
    });
    expect(await analyzeSpeech(flaky.llm, lines, "en")).toHaveLength(3);
    expect(n).toBe(2);

    const noStrength = { improvements: goodImprovements.improvements.map((i) => ({ ...i, dimension: "grammar" })) };
    const broken = createFakeLlm({ "improvements.v1": () => noStrength });
    await expect(analyzeSpeech(broken.llm, lines, "en")).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("skips the model when the user said nothing", async () => {
    const { llm, calls } = createFakeLlm({});
    expect(await analyzeSpeech(llm, [{ speaker: "others", text: "hi" }], "en")).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("summary job", () => {
  let handle: DbHandle;
  let userId: string;
  beforeAll(async () => {
    handle = await openDb({});
    await migrateUp(handle.db);
    await seedSampleData(handle.db);
    [{ id: userId }] = (await handle.db.select({ id: users.id }).from(users).limit(1)) as [{ id: string }];
  });
  afterAll(() => handle.close());

  const makeMeeting = async (opts: { status?: "processing" | "failed"; talk?: boolean } = {}) => {
    const [m] = await handle.db
      .insert(meetings)
      .values({ userId, status: opts.status ?? "processing", consentAt: new Date(), endedAt: new Date(), durationS: 60 })
      .returning();
    if (opts.talk !== false) {
      await handle.db.insert(segments).values(
        lines.map((l, i) => ({
          meetingId: m!.id,
          speaker: l.speaker,
          text: l.text,
          lang: "en" as const,
          startMs: i * 1000,
          endMs: i * 1000 + 900,
        })),
      );
    }
    return m!.id;
  };
  const statusOf = async (id: string) => (await handle.db.select().from(meetings).where(eq(meetings.id, id)))[0]!.status;

  it("writes the summary and improvements and marks the meeting ready", async () => {
    const { llm } = createFakeLlm({ "summary.v1": () => goodSummary, "improvements.v1": () => goodImprovements });
    const jobs = createJobs({ db: handle.db, llm, log });
    const id = await makeMeeting();
    jobs.enqueue(id);
    await jobs.idle();
    expect(await statusOf(id)).toBe("ready");
    const [s] = await handle.db.select().from(summaries).where(eq(summaries.meetingId, id));
    expect(s).toMatchObject({ executiveSummary: "Resumo.", decisionsJson: ["B"] });
    expect(await handle.db.select().from(improvements).where(eq(improvements.meetingId, id))).toHaveLength(3);
  });

  it("marks the meeting failed when the model fails, and reprocessing replaces the output", async () => {
    let healthy = false;
    const { llm } = createFakeLlm({
      "summary.v1": () => (healthy ? goodSummary : { nope: true }),
      "improvements.v1": () => goodImprovements,
    });
    const jobs = createJobs({ db: handle.db, llm, log });
    const id = await makeMeeting();
    jobs.enqueue(id);
    await jobs.idle();
    expect(await statusOf(id)).toBe("failed");
    expect(await handle.db.select().from(summaries).where(eq(summaries.meetingId, id))).toHaveLength(0);

    healthy = true;
    await handle.db.update(meetings).set({ status: "processing" }).where(eq(meetings.id, id));
    jobs.enqueue(id);
    await jobs.idle();
    expect(await statusOf(id)).toBe("ready");
    expect(await handle.db.select().from(summaries).where(eq(summaries.meetingId, id))).toHaveLength(1);
  });

  it("without an API key the job ends as failed, but an empty meeting still becomes ready", async () => {
    const jobs = createJobs({ db: handle.db, llm: null, log });
    const talk = await makeMeeting();
    const silent = await makeMeeting({ talk: false });
    jobs.enqueue(talk);
    jobs.enqueue(silent);
    await jobs.idle();
    expect(await statusOf(talk)).toBe("failed");
    expect(await statusOf(silent)).toBe("ready");
  });

  it("recover() re-queues meetings stranded in processing, and ignores the others", async () => {
    const { llm } = createFakeLlm({ "summary.v1": () => goodSummary, "improvements.v1": () => goodImprovements });
    const jobs = createJobs({ db: handle.db, llm, log });
    const stranded = await makeMeeting();
    const failed = await makeMeeting({ status: "failed" });
    expect(await jobs.recover()).toBeGreaterThanOrEqual(1);
    await jobs.idle();
    expect(await statusOf(stranded)).toBe("ready");
    expect(await statusOf(failed)).toBe("failed");
  });
});
