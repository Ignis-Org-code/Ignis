// What Ignis is doing right now, shared by the floating presence pill and the live meeting card.
// A tiny external store (no context) so api.ts and non-React code can report work too.
import { useSyncExternalStore } from "react";

/** AI work the pill can name. Add a key here and a label in i18n (`thinking*`). */
export type JobKind = "summary" | "hint" | "practice";

export type LiveHint = { id: number; suggestion: string; gloss: string; trigger: "auto" | "manual"; atMs: number };

export type LiveMeeting = {
  startedAt: number;
  hints: LiveHint[];
  /** Ignis is looking for a word right now. */
  finding: boolean;
};

type State = {
  /** AI calls in flight outside a meeting, most recent last. */
  jobs: JobKind[];
  meeting: LiveMeeting | null;
};

let state: State = { jobs: [], meeting: null };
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
// Preview only: the desktop app streams real hints. Until the web app gets audio, a meeting
// here plays sample hints on a timer so the card and the pill can be seen working.

const samplePool: Array<Pick<LiveHint, "suggestion" | "gloss">> = [
  { suggestion: "spreadsheet", gloss: "planilha" },
  { suggestion: "postpone", gloss: "adiar" },
  { suggestion: "deadline", gloss: "prazo" },
  { suggestion: "follow up", gloss: "dar retorno" },
  { suggestion: "bottleneck", gloss: "gargalo" },
  { suggestion: "rough estimate", gloss: "estimativa aproximada" },
  { suggestion: "on track", gloss: "dentro do prazo" },
];

const FIRST_AUTO_MS = 7000;
const AUTO_EVERY_MS = 18000;
const FIND_MS = 1600;

let autoTimer: ReturnType<typeof setTimeout> | undefined;
let findTimer: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;

function scheduleAuto(delay: number) {
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    findHint("auto");
    scheduleAuto(AUTO_EVERY_MS);
  }, delay);
}

function findHint(trigger: LiveHint["trigger"]) {
  const m = state.meeting;
  if (!m || m.finding) return;
  set({ meeting: { ...m, finding: true } });
  findTimer = setTimeout(() => {
    const cur = state.meeting;
    if (!cur) return;
    const pick = samplePool[cur.hints.length % samplePool.length]!;
    const hint: LiveHint = { ...pick, id: nextId++, trigger, atMs: Date.now() - cur.startedAt };
    set({ meeting: { ...cur, finding: false, hints: [...cur.hints, hint] } });
  }, FIND_MS);
}

export function startMeeting() {
  if (state.meeting) return;
  set({ meeting: { startedAt: Date.now(), hints: [], finding: false } });
  scheduleAuto(FIRST_AUTO_MS);
}

/** The person asked for a word (the manual hint). Pushes the next automatic one back. */
export function askForHint() {
  findHint("manual");
  scheduleAuto(AUTO_EVERY_MS);
}

export function endMeeting() {
  clearTimeout(autoTimer);
  clearTimeout(findTimer);
  set({ meeting: null });
}
