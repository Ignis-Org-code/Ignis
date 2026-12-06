import { describe, expect, it } from "vitest";
import { detectStutter } from "./stutter.js";

const at = (partial: string, silentMs: number) => detectStutter({ partial, changedAtMs: 1000 }, 1000 + silentMs);

describe("detectStutter", () => {
  it("fires on a pause of 1.2 s or more in the middle of a sentence", () => {
    expect(at("I need to send the", 1200)).toBe("pause");
    expect(at("I need to send the", 1199)).toBeNull();
  });

  it("fires on a filler followed by 0.8 s of silence, sooner than a plain pause", () => {
    expect(at("so the numbers from the um", 800)).toBe("filler");
    expect(at("so the numbers from the uh,", 800)).toBe("filler");
    expect(at("so the numbers from the um", 799)).toBeNull();
    expect(at("so the numbers from the spreadsheet", 800)).toBeNull();
  });

  it("does not fire after a finished sentence or with nothing being said", () => {
    expect(at("I sent the deck yesterday.", 5000)).toBeNull();
    expect(at("Did you send it?", 5000)).toBeNull();
    expect(at("", 5000)).toBeNull();
    expect(at("   ", 5000)).toBeNull();
  });

  it("a filler right after a sentence end still counts as stuck", () => {
    expect(at("Okay. Um", 900)).toBe("filler");
  });

  it("honours custom thresholds", () => {
    const state = { partial: "we should", changedAtMs: 0 };
    expect(detectStutter(state, 500, { pauseMs: 400, fillerPauseMs: 200 })).toBe("pause");
  });
});
