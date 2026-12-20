import { describe, expect, it } from "vitest";
import {
  cutLive,
  mergeSpeakers,
  noTranslation,
  onDraft,
  onPartial,
  onSegment,
  onTranslated,
  onTranslationError,
  setState,
  whyUnavailable,
  type LiveTranslation,
} from "./live-translation";

const on = setState(noTranslation, { on: true, direction: "others_to_native" });
const said = (tr: LiveTranslation, utterance: string, text: string, speakerKey: string | null = "others:0") =>
  onPartial(tr, { speaker: speakerKey === "me" ? "me" : "others", speakerKey, utterance, text }, 1000);
const segment = (id: string, utterance: string, text: string, startMs: number, speakerKey: string | null = "others:0") => ({
  id,
  utterance,
  text,
  startMs,
  speakerKey,
  speaker: "others" as const,
});

describe("live translation turns (#99, #101)", () => {
  it("replaces drafts instead of adding to them, in the same row", () => {
    let tr = said(on, "u1", "Sure, I");
    tr = said(tr, "u1", "Sure, I will send");
    tr = onDraft(tr, { utterance: "u1", text: "Claro, eu" }, 1200);
    tr = onDraft(tr, { utterance: "u1", text: "Claro, vou enviar", stableChars: 6 }, 1300);
    expect(tr.turns).toHaveLength(1);
    expect(tr.turns[0]).toMatchObject({ key: "u1", original: "Sure, I will send", translation: "Claro, vou enviar", stableChars: 6 });
  });

  it("keeps the row and the draft when the segment is confirmed, then takes the final translation", () => {
    let tr = onDraft(said(on, "u1", "Sure"), { utterance: "u1", text: "Claro" }, 1200);
    tr = onSegment(tr, segment("s1", "u1", "Sure.", 900));
    expect(tr.turns[0]).toMatchObject({ key: "u1", status: "final", original: "Sure.", translation: "Claro", translated: false });
    tr = onTranslated(tr, { segmentId: "s1", utterance: "u1", text: "Claro." });
    expect(tr.turns[0]).toMatchObject({ key: "u1", translation: "Claro.", translated: true });
    // A late draft does not undo it.
    expect(onDraft(tr, { utterance: "u1", text: "Cla" }, 1500)).toBe(tr);
  });

  it("never locks more characters than the draft has", () => {
    expect(onDraft(on, { utterance: "u1", text: "Oi", stableChars: 9 }, 0).turns[0]!.stableChars).toBe(2);
  });

  it("splits one utterance confirmed with two voices", () => {
    let tr = said(on, "u1", "Ready? Yes.");
    tr = onSegment(tr, segment("s1", "u1", "Ready?", 100, "others:0"));
    tr = onSegment(tr, segment("s2", "u1", "Yes.", 900, "others:1"));
    tr = onTranslated(tr, { segmentId: "s2", utterance: "u1", text: "Sim." });
    tr = onTranslated(tr, { segmentId: "s1", utterance: "u1", text: "Pronto?" });
    expect(tr.turns.map((x) => [x.key, x.speakerKey, x.translation])).toEqual([
      ["u1", "others:0", "Pronto?"],
      ["s2", "others:1", "Sim."],
    ]);
  });

  it("orders confirmed turns by when they started and leaves the ones in progress at the end", () => {
    let tr = said(said(on, "u1", "a"), "u2", "b", "me");
    tr = onSegment(tr, segment("s9", "u9", "late", 500));
    tr = onSegment(tr, segment("s3", "u3", "early", 100));
    expect(tr.turns.map((x) => x.utterance)).toEqual(["u3", "u9", "u1", "u2"]);
  });

  it("shows an unknown voice as null and keeps the last known one in drafts", () => {
    let tr = said(on, "u1", "a", null);
    expect(tr.turns[0]!.speakerKey).toBeNull();
    tr = said(tr, "u1", "a b", "others:1");
    tr = said(tr, "u1", "a b c", null);
    expect(tr.turns[0]!.speakerKey).toBe("others:1");
  });

  it("renames a merged voice everywhere", () => {
    const tr = said(said(on, "u1", "a", "others:2"), "u2", "b", "others:0");
    expect(mergeSpeakers(tr.turns, "others:2", "others:1").map((x) => x.speakerKey)).toEqual(["others:1", "others:0"]);
  });

  it("collects nothing while off, and drops what was in progress when switched off", () => {
    expect(said(noTranslation, "u1", "a").turns).toEqual([]);
    const tr = onSegment(said(said(on, "u1", "a"), "u2", "b"), segment("s1", "u1", "a.", 0));
    expect(setState(tr, { on: false }).turns.map((x) => x.key)).toEqual(["u1"]);
  });

  it("keeps an unfinished turn on screen after a drop, no longer as live", () => {
    expect(cutLive(said(on, "u1", "I was say")).turns[0]).toMatchObject({ status: "cut", original: "I was say" });
  });

  it("handles the translation errors without touching the rest", () => {
    const tr = said(on, "u1", "a");
    const failed = onTranslationError(tr, { code: "translation_failed", utterance: "u1" })!;
    expect(failed).toMatchObject({ on: true, failures: 1, turns: [{ failed: true }] });
    expect(onTranslated(failed, { segmentId: "s1", utterance: "u1", text: "b" })).toMatchObject({
      failures: 0,
      turns: [{ failed: false }],
    });
    expect(onTranslationError(tr, { code: "translation_failed" })).toMatchObject({ on: true, failures: 1 });
    expect(onTranslationError(tr, { code: "translation_limit" })).toMatchObject({ on: true, limited: true });
    expect(onTranslationError(tr, { code: "translation_unavailable", reason: "time_limit" })).toMatchObject({
      on: false,
      unavailable: "time_limit",
    });
    expect(onTranslationError(tr, { code: "translation_unavailable", reason: "no_llm" })).toMatchObject({
      on: false,
      unavailable: "no_llm",
    });
    expect(onTranslationError(tr, { code: "stt_failed" })).toBeNull();
  });

  it("says why the button cannot be used", () => {
    const m = { lang: "en", caps: { translate: true, liveTranslation: true }, translation: noTranslation };
    expect(whyUnavailable(m, "pt")).toBeNull();
    expect(whyUnavailable(m, "en")).toBe("same_language");
    expect(whyUnavailable({ ...m, caps: { translate: true } }, "pt")).toBe("disabled");
    expect(whyUnavailable({ ...m, caps: { translate: false } }, "pt")).toBe("no_llm");
    expect(whyUnavailable({ ...m, caps: null }, "pt")).toBeNull(); // unknown: the server answers
  });
});
