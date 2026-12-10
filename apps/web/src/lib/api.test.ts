import { afterEach, describe, expect, it, vi } from "vitest";
import { getMeeting } from "./api";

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
