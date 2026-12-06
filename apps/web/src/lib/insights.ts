// The person's own progress data for Overview, My words and Practice (issue #69).
//
// A real account never sees example data: until GET /insights/overview, /insights/recurring
// and the words endpoints exist (#35–#39), these pages show their empty states.
// The example data from sample-data.ts and meeting-data.ts shows only when the app is started
// with VITE_SAMPLE_DATA=1 (`npm run dev:sample`), for local previews and screenshots.
// The demo mode of #41 will switch it on in the same place.
//
// When the endpoints exist, replace the bodies below with API calls; the pages keep these shapes.
import * as sample from "./sample-data";
import * as meetings from "./meeting-data";
import type { Word, WeekMove } from "./sample-data";
import type { RecurringError, WeekStat } from "./meeting-data";

export const sampleMode = import.meta.env.VITE_SAMPLE_DATA === "1";

export type Overview = {
  weekLabel: string; // ISO week, e.g. "2026-W48"
  meetings: number; // meetings with Ignis this week
  minutesSpoken: number;
  moves: WeekMove[];
  needed: { wordId: string; times: number }[];
  weekly: WeekStat[]; // last six weeks, oldest first
  recurring: RecurringError[];
};

/** Monday-based ISO week label for today, so the empty Overview still names the current week. */
export function isoWeek(d = new Date()): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

const emptyOverview = (): Overview => ({
  weekLabel: isoWeek(),
  meetings: 0,
  minutesSpoken: 0,
  moves: [],
  needed: [],
  weekly: [],
  recurring: [],
});

export function getOverview(): Overview {
  if (!sampleMode) return emptyOverview();
  return {
    weekLabel: sample.week.label,
    meetings: sample.week.meetings,
    minutesSpoken: meetings.minutesSpokenThisWeek,
    moves: sample.week.moves,
    needed: sample.week.needed,
    weekly: meetings.weekly,
    recurring: meetings.recurring,
  };
}

/** True when the person has no data at all yet: a new account. */
export const isNewAccount = (o: Overview, words: Word[]) =>
  o.meetings === 0 && o.weekly.length === 0 && o.recurring.length === 0 && words.length === 0;

export function getWords(): Word[] {
  return sampleMode ? sample.words : [];
}

export const wordById = (id: string) => getWords().find((w) => w.id === id);
