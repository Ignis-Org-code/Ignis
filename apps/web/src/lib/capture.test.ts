import { describe, expect, it } from "vitest";
import { createSilenceWatch, micErrorCode } from "./capture";

const loud = new Int16Array(1600).fill(8000);
const quiet = new Int16Array(1600);

describe("micErrorCode", () => {
  it.each([
    ["NotAllowedError", "mic_denied"],
    ["NotFoundError", "mic_missing"],
    ["NotReadableError", "mic_busy"],
    ["SomethingElse", "audio_failed"],
  ])("%s -> %s", (name, code) => expect(micErrorCode({ name })).toBe(code));
  it("copes with non-errors", () => expect(micErrorCode(undefined)).toBe("audio_failed"));
});

describe("silence watch", () => {
  it("flags 30 s without voice once, and clears when voice returns", () => {
    const w = createSilenceWatch();
    expect(w.feed(loud, 0)).toBeNull();
    expect(w.feed(quiet, 20_000)).toBeNull();
    expect(w.feed(quiet, 30_000)).toBe(true);
    expect(w.feed(quiet, 31_000)).toBeNull(); // already told
    expect(w.feed(loud, 32_000)).toBe(false);
    expect(w.feed(quiet, 33_000)).toBeNull();
  });
  it("counts from the first frame, so a muted microphone from the start is caught", () => {
    const w = createSilenceWatch();
    w.feed(quiet, 5_000);
    expect(w.feed(quiet, 35_000)).toBe(true);
  });
});
