import { describe, expect, it } from "vitest";
import { startOfWeek, weekStats } from "./overview";
import type { MeetingListItem } from "./api";

const m = (startedAt: Date, durationS: number | null, status: MeetingListItem["status"] = "ready"): MeetingListItem => ({
  id: startedAt.toISOString(),
  status,
  startedAt: startedAt.toISOString(),
  durationS,
  hintCount: 0,
});

describe("startOfWeek", () => {
  it("is the Monday of the same week, at midnight", () => {
    expect(startOfWeek(new Date(2026, 11, 18, 15, 30))).toEqual(new Date(2026, 11, 14)); // Friday -> Monday 14
    expect(startOfWeek(new Date(2026, 11, 20, 23, 0))).toEqual(new Date(2026, 11, 14)); // Sunday -> same week
    expect(startOfWeek(new Date(2026, 11, 14, 0, 0))).toEqual(new Date(2026, 11, 14)); // Monday itself
  });
});

describe("weekStats", () => {
  const now = new Date(2026, 11, 18, 12, 0);
  it("counts only this week's meetings and adds up their minutes", () => {
    const items = [
      m(new Date(2026, 11, 18, 9, 0), 1800),
      m(new Date(2026, 11, 14, 8, 0), 630),
      m(new Date(2026, 11, 13, 22, 0), 3600), // Sunday of last week
    ];
    expect(weekStats(items, now)).toEqual({ meetings: 2, minutes: 41 });
  });
  it("counts a live meeting without minutes", () => {
    expect(weekStats([m(new Date(2026, 11, 18, 11, 0), null, "live")], now)).toEqual({ meetings: 1, minutes: 0 });
  });
  it("is zero with no meetings", () => {
    expect(weekStats([], now)).toEqual({ meetings: 0, minutes: 0 });
  });
});
