import { afterEach, describe, expect, it, vi } from "vitest";

// sampleMode is read once when the module loads, so each case loads a fresh copy.
async function load(sample: boolean) {
  vi.resetModules();
  vi.stubEnv("VITE_SAMPLE_DATA", sample ? "1" : "");
  return import("./insights");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a new account (no sample data)", () => {
  it("has no meetings, words or stats, so pages show empty states", async () => {
    const m = await load(false);
    const o = m.getOverview();
    expect(m.sampleMode).toBe(false);
    expect(o).toMatchObject({ meetings: 0, minutesSpoken: 0, moves: [], needed: [], weekly: [], recurring: [] });
    expect(m.getWords()).toEqual([]);
    expect(m.isNewAccount(o, m.getWords())).toBe(true);
  });

  it("does not show Ana's example words", async () => {
    const m = await load(false);
    expect(m.wordById("postpone")).toBeUndefined();
  });
});

describe("sample mode (npm run dev:sample)", () => {
  it("shows the example data", async () => {
    const m = await load(true);
    const o = m.getOverview();
    expect(m.sampleMode).toBe(true);
    expect(o.meetings).toBeGreaterThan(0);
    expect(m.getWords().length).toBeGreaterThan(0);
    expect(m.wordById("postpone")?.native).toBe("adiar");
    expect(m.isNewAccount(o, m.getWords())).toBe(false);
  });
});

describe("isoWeek", () => {
  it("labels ISO weeks, including the ones that cross a year", async () => {
    const { isoWeek } = await load(false);
    expect(isoWeek(new Date(2026, 10, 27))).toBe("2026-W48"); // Fri 27 Nov 2026
    expect(isoWeek(new Date(2026, 0, 1))).toBe("2026-W01"); // Thu 1 Jan 2026
    expect(isoWeek(new Date(2027, 0, 1))).toBe("2026-W53"); // Fri 1 Jan 2027 belongs to 2026's last week
    expect(isoWeek(new Date(2024, 11, 30))).toBe("2025-W01"); // Mon 30 Dec 2024
  });
});
