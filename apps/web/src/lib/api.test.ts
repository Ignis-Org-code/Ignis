import { afterEach, describe, expect, it, vi } from "vitest";
import { getMeeting, listMeetings, mapMetrics } from "./api";

afterEach(() => vi.unstubAllGlobals());

const detail = (status: string) => ({
  meeting: { id: "m1", status, startedAt: "2026-12-06T10:00:00Z", durationS: null },
  segments: [],
  hints: [],
  translations: [],
  summary: null,
  improvements: [],
});

describe("getMeeting", () => {
  it.each(["live", "processing", "ready", "failed"])("keeps the %s status as the server sent it", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(detail(status)))));
    expect((await getMeeting("m1"))?.status).toBe(status);
  });
  it("is null when the meeting does not exist", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "not_found" }), { status: 404 })));
    expect(await getMeeting("nope")).toBeNull();
  });

  it("maps a full meeting: no summary yet, hints without a suggestion dropped, translation directions", async () => {
    const body = {
      ...detail("processing"),
      meeting: { id: "m1", status: "processing", startedAt: "2026-12-06T10:00:00Z", durationS: 185 },
      segments: [{ id: "s1", speaker: "me", text: "Hello", startMs: 0, meetingId: "m1" }],
      hints: [
        { atMs: 900, triggerType: "auto", accepted: true, suggestionsJson: [{ suggestion: "postpone", gloss_pt: "adiar" }] },
        { atMs: 1200, triggerType: "manual", accepted: false, suggestionsJson: [] },
      ],
      translations: [
        { id: "t1", atMs: 10, direction: "others_to_native", sourceText: "Hi", translatedText: "Oi" },
        { id: "t2", atMs: 20, direction: "me_to_meeting", sourceText: "Tchau", translatedText: "Bye" },
      ],
      summary: null,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body))));
    const m = (await getMeeting("m1"))!;
    expect(m.durationMin).toBe(3);
    expect(m.summary).toBeNull();
    expect(m.transcript).toEqual([{ id: "s1", speaker: "me", text: "Hello", startMs: 0 }]);
    expect(m.hints).toEqual([{ atMs: 900, suggestion: "postpone", gloss: "adiar", trigger: "auto", accepted: true }]);
    expect(m.translations.map((t) => t.direction)).toEqual(["othersToNative", "meToMeeting"]);
  });

  it("maps a ready summary", async () => {
    const body = {
      ...detail("ready"),
      summary: { executiveSummary: "Moved the review.", topicsJson: ["slides"], decisionsJson: ["Monday"], nextStepsJson: ["send deck"] },
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body))));
    expect((await getMeeting("m1"))?.summary).toEqual({
      executive: "Moved the review.",
      topics: ["slides"],
      decisions: ["Monday"],
      nextSteps: ["send deck"],
    });
  });
});

describe("speech metrics and stutters (#68)", () => {
  const hints = [{ triggerType: "auto" as const }, { triggerType: "auto" as const }, { triggerType: "manual" as const }];
  const raw = { minutesSpoken: 11, wpm: 118, wpmRange: [110, 150], fillers: { count: 14, examples: ["um", "like"] } };

  it("maps the metrics, counting hints from the meeting's own hints", () => {
    expect(mapMetrics(raw, hints)).toEqual({ ...raw, hints: { auto: 2, manual: 1 } });
  });

  it("gives null (no panel, no invented zeros) when metrics are missing or incomplete", () => {
    expect(mapMetrics(null, hints)).toBeNull();
    expect(mapMetrics(undefined, hints)).toBeNull();
    expect(mapMetrics({ ...raw, wpm: undefined }, hints)).toBeNull();
    expect(mapMetrics({ ...raw, wpmRange: [110] }, hints)).toBeNull();
    expect(mapMetrics({ ...raw, fillers: null }, hints)).toBeNull();
  });

  it("reaches the meeting detail, and stays null while the API sends null", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...detail("ready"), metrics: raw }))));
    expect((await getMeeting("m1"))?.metrics?.wpm).toBe(118);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...detail("ready"), metrics: null }))));
    expect((await getMeeting("m1"))?.metrics).toBeNull();
  });

  it("keeps the stutter count of each meeting in the list", async () => {
    const meetings = [{ id: "m1", status: "ready", startedAt: "2026-12-06T10:00:00Z", durationS: 60, hintCount: 3, stutterCount: 2 }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ meetings, nextCursor: null }))));
    expect((await listMeetings())[0]?.stutterCount).toBe(2);
  });
});
