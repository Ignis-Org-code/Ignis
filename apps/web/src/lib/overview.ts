// The numbers on Overview, worked out from the person's own meetings (GET /meetings).
import type { MeetingListItem } from "./api";

/** Monday 00:00, local time, of the week `now` is in. */
export function startOfWeek(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/** Meetings started this week and the minutes they lasted (a meeting still live adds no minutes yet). */
export function weekStats(items: MeetingListItem[], now = new Date()) {
  const from = startOfWeek(now).getTime();
  const week = items.filter((m) => new Date(m.startedAt).getTime() >= from);
  const seconds = week.reduce((s, m) => s + (m.durationS ?? 0), 0);
  return { meetings: week.length, minutes: Math.round(seconds / 60) };
}
