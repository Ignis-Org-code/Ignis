// Stutter detector (RF-03, E3-1). Pure: the gateway feeds it the "me" channel's partial text with
// timestamps and asks, on a timer, whether the person is stuck right now.

export type StutterConfig = {
  /** A pause this long in the middle of a sentence counts as stuck. */
  pauseMs: number;
  /** A trailing filler ("um", "uh"...) followed by this much silence counts as stuck. */
  fillerPauseMs: number;
};

export const DEFAULT_STUTTER: StutterConfig = { pauseMs: 1200, fillerPauseMs: 800 };

export type StutterState = {
  /** Text of the utterance in progress (latest partial). Empty when nobody is mid-sentence. */
  partial: string;
  /** When that partial last changed, in ms on any clock the caller uses consistently. */
  changedAtMs: number;
};

export type StutterReason = "pause" | "filler";

const FILLERS = new Set(["uh", "um", "hmm", "hm", "er", "erm", "ah", "eh", "uhm", "hmmm", "ããã", "hum", "é", "né"]);
const SENTENCE_END = /[.!?…]["')\]]*$/;

const lastWord = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[,.;:!?…"'()[\]]+$/g, "")
    .split(/\s+/)
    .pop() ?? "";

/** Is the person stuck right now? Returns why, or null. */
export function detectStutter(state: StutterState, nowMs: number, cfg: StutterConfig = DEFAULT_STUTTER): StutterReason | null {
  const text = state.partial.trim();
  if (!text) return null;
  const silent = nowMs - state.changedAtMs;
  if (FILLERS.has(lastWord(text)) && silent >= cfg.fillerPauseMs) return "filler";
  // A finished sentence followed by quiet is just a pause between sentences, not a stutter.
  if (!SENTENCE_END.test(text) && silent >= cfg.pauseMs) return "pause";
  return null;
}
