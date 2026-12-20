// Live translation (#99): the conversation as the card shows it, one turn per utterance, built from
// the socket's events. Pure functions: live.ts feeds them, the store keeps the result.
// Contract: docs/frontend-traducao-ao-vivo.md, section 4.

export type Direction = "others_to_native" | "me_to_meeting" | "both";
export type UnavailableReason = "no_llm" | "disabled" | "same_language" | "time_limit";

export type Turn = {
  /** Stable while the turn goes from draft to confirmed, so its row is never remounted. */
  key: string;
  utterance: string;
  speaker: "me" | "others";
  /** "me", "others:0", "room:1"... or null while the voice is not known. */
  speakerKey: string | null;
  original: string;
  translation: string;
  /** How many characters at the start of `translation` will not change any more. */
  stableChars: number;
  /** live: still being said · final: confirmed · cut: the connection dropped before it was confirmed. */
  status: "live" | "final" | "cut";
  /** `translation` is the final one, not a draft. */
  translated: boolean;
  failed?: boolean;
  segmentId?: string;
  /** Estimated while live, the server's once confirmed. */
  startMs: number;
};

export type LiveTranslation = {
  /** What the server says, never what was clicked. */
  on: boolean;
  direction: Direction;
  /** A click is waiting for the server's `translation.state`. */
  pending: "start" | "stop" | null;
  /** The server refused, and why. */
  unavailable: UnavailableReason | null;
  /** Translations that failed since the last one that worked. */
  failures: number;
  /** The server is saving calls: only whole sentences are translated. */
  limited: boolean;
  /** Confirmed turns in the order they were said, then the ones in progress in order of arrival. */
  turns: Turn[];
};

export const noTranslation: LiveTranslation = {
  on: false,
  direction: "others_to_native",
  pending: null,
  unavailable: null,
  failures: 0,
  limited: false,
  turns: [],
};

/** Whether this person's speech is translated at all in this direction. */
export const isTranslated = (speaker: Turn["speaker"], direction: Direction) =>
  direction === "both" || (direction === "me_to_meeting") === (speaker === "me");

const DIRECTIONS: readonly unknown[] = ["others_to_native", "me_to_meeting", "both"];
const REASONS: readonly unknown[] = ["no_llm", "disabled", "same_language", "time_limit"];

const order = (turns: Turn[]) => [
  ...turns.filter((x) => x.status !== "live").sort((a, b) => a.startMs - b.startMs),
  ...turns.filter((x) => x.status === "live"),
];
const replace = (tr: LiveTranslation, i: number, patch: Partial<Turn>): LiveTranslation => ({
  ...tr,
  turns: tr.turns.map((x, j) => (j === i ? { ...x, ...patch } : x)),
});
const channelOf = (speakerKey: string | null): Turn["speaker"] => (speakerKey === "me" ? "me" : "others");

/** `translation.state`, or the `translation` field of `ready`. Absent in `ready` means an API without it: off. */
export function setState(tr: LiveTranslation, s: { on?: boolean; direction?: string } | undefined): LiveTranslation {
  const on = s?.on === true;
  return {
    ...tr,
    on,
    direction: DIRECTIONS.includes(s?.direction) ? (s!.direction as Direction) : tr.direction,
    pending: null,
    unavailable: on ? null : tr.unavailable,
    failures: 0,
    limited: false,
    // Nothing more will come for what was being said when it was switched off.
    turns: on ? tr.turns : tr.turns.filter((x) => x.status !== "live"),
  };
}

/** After a reconnect the server starts new utterances: what was in progress stays, but will not be confirmed. */
export function cutLive(tr: LiveTranslation): LiveTranslation {
  if (!tr.turns.some((x) => x.status === "live")) return tr;
  return { ...tr, turns: order(tr.turns.map((x) => (x.status === "live" ? { ...x, status: "cut" } : x))) };
}

export function onPartial(
  tr: LiveTranslation,
  ev: { speaker: Turn["speaker"]; speakerKey?: string | null; utterance?: string; text: string },
  elapsedMs: number,
): LiveTranslation {
  if (!tr.on || !ev.utterance) return tr;
  const i = tr.turns.findIndex((x) => x.utterance === ev.utterance);
  // Keep the last known voice when a draft loses it, so the name does not flicker back to "…".
  if (i >= 0)
    return tr.turns[i]!.status === "live"
      ? replace(tr, i, { original: ev.text, speakerKey: ev.speakerKey ?? tr.turns[i]!.speakerKey })
      : tr;
  return { ...tr, turns: [...tr.turns, newTurn(ev.utterance, ev.speaker, ev.speakerKey ?? null, ev.text, elapsedMs)] };
}

const newTurn = (utterance: string, speaker: Turn["speaker"], speakerKey: string | null, original: string, startMs: number): Turn => ({
  key: utterance,
  utterance,
  speaker,
  speakerKey,
  original,
  translation: "",
  stableChars: 0,
  status: "live",
  translated: false,
  startMs,
});

/** A confirmed segment. The first one of an utterance takes over its draft; more voices add their own turns. */
export function onSegment(
  tr: LiveTranslation,
  s: { id: string; speaker: Turn["speaker"]; speakerKey?: string | null; utterance?: string; text: string; startMs: number },
): LiveTranslation {
  const utterance = s.utterance ?? s.id;
  const confirmed = { original: s.text, speakerKey: s.speakerKey ?? null, status: "final" as const, segmentId: s.id, startMs: s.startMs };
  const bySegment = tr.turns.findIndex((x) => x.segmentId === s.id);
  const i = bySegment >= 0 ? bySegment : tr.turns.findIndex((x) => x.utterance === utterance && x.status === "live");
  if (i >= 0) {
    const next = replace(tr, i, confirmed);
    return { ...next, turns: order(next.turns) };
  }
  if (!tr.on) return tr;
  return { ...tr, turns: order([...tr.turns, { ...newTurn(utterance, s.speaker, null, "", 0), key: s.id, ...confirmed }]) };
}

/** A draft. It replaces the previous one whole. */
export function onDraft(
  tr: LiveTranslation,
  ev: { utterance: string; speakerKey?: string | null; text: string; stableChars?: number },
  elapsedMs: number,
): LiveTranslation {
  if (!tr.on) return tr;
  const draft = { translation: ev.text, stableChars: Math.min(Math.max(0, ev.stableChars ?? 0), ev.text.length) };
  const own = tr.turns.filter((x) => x.utterance === ev.utterance);
  if (own.length === 0) {
    const turn = newTurn(ev.utterance, channelOf(ev.speakerKey ?? null), ev.speakerKey ?? null, "", elapsedMs);
    return { ...tr, turns: [...tr.turns, { ...turn, ...draft }] };
  }
  // A late draft must not undo a final translation, nor land on one of several confirmed voices.
  if (own.length > 1 || own[0]!.translated) return tr;
  const x = own[0]!;
  return replace(tr, tr.turns.indexOf(x), { ...draft, speakerKey: x.status === "live" ? (ev.speakerKey ?? x.speakerKey) : x.speakerKey });
}

export function onTranslated(tr: LiveTranslation, ev: { segmentId: string; utterance?: string; text: string }): LiveTranslation {
  let i = tr.turns.findIndex((x) => x.segmentId === ev.segmentId);
  if (i < 0) i = tr.turns.findIndex((x) => x.utterance === ev.utterance && x.status === "live");
  const ok = { ...tr, failures: 0 };
  if (i < 0) return ok;
  return replace(ok, i, {
    translation: ev.text,
    stableChars: ev.text.length,
    translated: true,
    failed: false,
    segmentId: ev.segmentId,
  });
}

/** The service decided two voices were the same person: rename everything already shown. */
export function mergeSpeakers<V extends { speakerKey?: string | null }>(items: V[], from: string, to: string): V[] {
  return items.map((x) => (x.speakerKey === from ? { ...x, speakerKey: to } : x));
}

/** A `translation_*` error. None of them ends the meeting. Returns null for codes that are not about translation. */
export function onTranslationError(
  tr: LiveTranslation,
  ev: { code: string; reason?: string; utterance?: string; segmentId?: string },
): LiveTranslation | null {
  switch (ev.code) {
    case "translation_unavailable":
      return {
        ...setState(tr, { on: false }),
        unavailable: REASONS.includes(ev.reason) ? (ev.reason as UnavailableReason) : "disabled",
      };
    case "translation_failed": {
      const failed = { ...tr, failures: tr.failures + 1 };
      // The contract does not say which turn failed yet; mark it when the server does.
      const i = tr.turns.findIndex(
        (x) => !x.translated && ((!!ev.segmentId && x.segmentId === ev.segmentId) || (!!ev.utterance && x.utterance === ev.utterance)),
      );
      return i < 0 ? failed : replace(failed, i, { failed: true });
    }
    case "translation_limit":
      return { ...tr, limited: true };
    default:
      return null;
  }
}

/** Why the button cannot be used, or null when it can. Unknown capabilities leave the answer to the server. */
export function whyUnavailable(
  m: {
    lang: string;
    caps: { translate: boolean; liveTranslation?: boolean } | null;
    translation: LiveTranslation;
  },
  nativeLang: string | undefined,
): UnavailableReason | null {
  if (m.translation.on) return null;
  if (m.translation.unavailable) return m.translation.unavailable;
  if (m.caps && !m.caps.liveTranslation) return m.caps.translate ? "disabled" : "no_llm";
  return nativeLang && m.lang === nativeLang ? "same_language" : null;
}
