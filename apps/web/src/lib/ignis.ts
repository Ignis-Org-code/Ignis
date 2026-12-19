// What Ignis is doing right now, shared by the floating presence pill and the live meeting card.
// A tiny external store (no context) so api.ts and non-React code can report work too.
import { useSyncExternalStore } from "react";
import type { Capabilities } from "./capabilities";
import type { LiveTranslation } from "./live-translation";

/** AI work the pill can name. Add a key here and a label in i18n (`thinking*`). */
export type JobKind = "summary" | "hint" | "practice";

export type LiveHint = {
  id: string;
  suggestion: string;
  gloss: string;
  /** Other options the model offered, best first (the card shows the first one large). */
  others: { suggestion: string; gloss: string }[];
  trigger: "auto" | "manual";
  atMs: number;
  /** When the card received it (Date.now()), to hide it after a few seconds. */
  shownAt: number;
  /** The word the person said they used (the suggestion or an alternative). */
  used?: string;
};

export type LiveSegment = { id: string; speaker: "me" | "others"; speakerKey?: string | null; text: string; startMs: number };

export type LiveMeeting = {
  /** Meeting id on the server. */
  id: string;
  /** The language the meeting is held in. */
  lang: "en" | "pt";
  /** What the server can do, null when it did not answer. */
  caps: Capabilities | null;
  /** The server tells the other people's voices apart. Undefined when it did not say. */
  diarization?: boolean;
  startedAt: number;
  hints: LiveHint[];
  /** Ignis is looking for a word right now. */
  finding: boolean;
  /** Finished sentences, in order. */
  segments: LiveSegment[];
  /** Last time words from the person's own microphone arrived (hides the hint: they are talking again). */
  meSpokeAt?: number;
  /** The sentence being said right now on each channel (replaced as the words arrive). */
  partial: { me?: string; others?: string };
  /** The voice behind the sentence being said on the "others" channel, null while unknown. */
  partialKey?: string | null;
  translation: LiveTranslation;
  /**
   * connecting: socket opening · live: listening · reconnecting: connection dropped, trying again ·
   * lost: gave up reconnecting · ending: closing and queueing the summary.
   */
  phase: "connecting" | "live" | "reconnecting" | "lost" | "ending";
  /** Last problem worth telling the person about (a code, translated by the UI). */
  error: string | null;
};

/** A short message shown on any page. `key` names a string in i18n; `href` makes it a link. */
export type Toast = { id: number; key: "toastReady" | "toastFailed" | "liveGone"; href?: string };

type State = {
  /** AI calls in flight outside a meeting, most recent last. */
  jobs: JobKind[];
  meeting: LiveMeeting | null;
  toasts: Toast[];
};

let state: State = { jobs: [], meeting: null, toasts: [] };
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function useIgnis(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Shows Ignis as thinking while `work` runs. Use it around any AI call. */
export async function think<V>(kind: JobKind, work: Promise<V>): Promise<V> {
  set({ jobs: [...state.jobs, kind] });
  try {
    return await work;
  } finally {
    const i = state.jobs.lastIndexOf(kind);
    set({ jobs: state.jobs.filter((_, j) => j !== i) });
  }
}

// ---- Live meeting --------------------------------------------------------------
// The state is written by lib/live.ts (microphone + socket); the card and the room page only read it.

/** The live meeting right now, for code outside React (keyboard shortcuts). */
export const getMeetingNow = () => state.meeting;

export function setMeeting(next: LiveMeeting | null) {
  set({ meeting: next });
}

export function updateMeeting(patch: (m: LiveMeeting) => LiveMeeting) {
  if (state.meeting) set({ meeting: patch(state.meeting) });
}

// ---- Toasts --------------------------------------------------------------------

let toastId = 0;
export function pushToast(toast: Omit<Toast, "id">) {
  set({ toasts: [...state.toasts, { ...toast, id: ++toastId }] });
}
export function dismissToast(id: number) {
  set({ toasts: state.toasts.filter((t) => t.id !== id) });
}
