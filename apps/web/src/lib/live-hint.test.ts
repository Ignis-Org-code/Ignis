import { describe, expect, it } from "vitest";
import { noTranslation } from "./live-translation";
import type { LiveHint, LiveMeeting } from "./ignis";
import { HINT_VISIBLE_MS, hintChoices, markUsed, visibleHint } from "./live-hint";

const hint = (over: Partial<LiveHint> = {}): LiveHint => ({
  id: "h1",
  suggestion: "postpone",
  gloss: "adiar",
  others: [
    { suggestion: "delay", gloss: "atrasar" },
    { suggestion: "put off", gloss: "deixar para depois" },
    { suggestion: "defer", gloss: "adiar" },
  ],
  trigger: "auto",
  atMs: 1000,
  shownAt: 10_000,
  ...over,
});
const meeting = (over: Partial<LiveMeeting> = {}): LiveMeeting => ({
  id: "m1",
  lang: "en",
  caps: null,
  translation: noTranslation,
  startedAt: 0,
  hints: [hint()],
  finding: false,
  segments: [],
  partial: {},
  phase: "live",
  error: null,
  ...over,
});

describe("live hint on the card (#65)", () => {
  it("shows the latest hint, then hides it after 8 s", () => {
    expect(visibleHint(meeting(), 10_000 + HINT_VISIBLE_MS - 1)?.id).toBe("h1");
    expect(visibleHint(meeting(), 10_000 + HINT_VISIBLE_MS)).toBeNull();
    expect(visibleHint(meeting({ hints: [] }), 10_000)).toBeNull();
  });

  it("hides it when the person speaks again, but not for the tail of the same breath", () => {
    expect(visibleHint(meeting({ meSpokeAt: 10_500 }), 11_000)?.id).toBe("h1");
    expect(visibleHint(meeting({ meSpokeAt: 12_000 }), 12_100)).toBeNull();
  });

  it("keeps the previous hint while a new search runs", () => {
    expect(visibleHint(meeting({ finding: true }), 60_000)?.id).toBe("h1");
  });

  it("offers the suggestion and at most two alternatives", () => {
    expect(hintChoices(hint()).map((c) => c.suggestion)).toEqual(["postpone", "delay", "put off"]);
    expect(hintChoices(hint({ others: [] })).map((c) => c.suggestion)).toEqual(["postpone"]);
  });

  it("marks the word used once; a second choice changes nothing", () => {
    const m = markUsed(meeting(), "h1", "delay")!;
    expect(m.hints[0]!.used).toBe("delay");
    expect(markUsed(m, "h1", "postpone")).toBeNull();
    expect(markUsed(meeting(), "nope", "postpone")).toBeNull();
  });
});
