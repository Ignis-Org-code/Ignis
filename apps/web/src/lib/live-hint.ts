// Which word the live card shows (#65, RF-03). A hint stays up for 8 s, or until the person starts
// speaking again, so it never sits on screen getting in the way. A search in progress keeps the last
// hint visible (dimmed) instead of clearing it.
import type { LiveHint, LiveMeeting } from "./ignis";

export const HINT_VISIBLE_MS = 8000;
/** Speech within this long after the hint appears is the same breath, not "speaking again". */
export const SPOKE_AGAIN_GRACE_MS = 1500;
/** The card shows the main suggestion and at most this many alternatives. */
export const MAX_ALTERNATIVES = 2;

export function visibleHint(m: Pick<LiveMeeting, "hints" | "finding" | "meSpokeAt">, now: number): LiveHint | null {
  const latest = m.hints[m.hints.length - 1];
  if (!latest) return null;
  if (m.finding) return latest; // "looking…" keeps the previous word on screen
  if (now - latest.shownAt >= HINT_VISIBLE_MS) return null;
  if (m.meSpokeAt !== undefined && m.meSpokeAt - latest.shownAt > SPOKE_AGAIN_GRACE_MS) return null;
  return latest;
}

/** The suggestion first, then up to two alternatives, each with its keyboard shortcut (Alt+1…3). */
export const hintChoices = (h: LiveHint) => [{ suggestion: h.suggestion, gloss: h.gloss }, ...h.others.slice(0, MAX_ALTERNATIVES)];

/** Marks the hint as used with this word. Only the first choice counts; returns null if nothing changes. */
export function markUsed(m: LiveMeeting, hintId: string, word: string): LiveMeeting | null {
  const i = m.hints.findIndex((h) => h.id === hintId);
  if (i < 0 || m.hints[i]!.used) return null;
  const hints = m.hints.slice();
  hints[i] = { ...hints[i]!, used: word };
  return { ...m, hints };
}
