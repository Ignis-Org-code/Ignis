// Names and colours of the people in a meeting (#100). The API sends a key per voice:
// "me", "others:0", "others:1"..., "room:0"... (room mode, later) or null when it could not tell.
import type { T } from "./i18n";

type Spoken = { speaker: "me" | "others"; speakerKey?: string | null };

const parse = (key: string) => {
  const [channel, n] = key.split(":");
  return { channel, index: Number.isInteger(Number(n)) && n ? Number(n) : 0 };
};

/** Lines from an API or a sample without voices still have a channel. null stays null: the voice is unknown. */
export const keyOf = (s: Spoken): string | null => (s.speakerKey !== undefined ? s.speakerKey : s.speaker === "me" ? "me" : "others:0");

/** Number the participants only when voices are told apart; otherwise all the others are one "Participant". */
export const hasVoices = (lines: Spoken[], diarization?: boolean) =>
  diarization ?? lines.some((s) => s.speakerKey?.startsWith("others:") && s.speakerKey !== "others:0");

/** The name shown before a line. `unknown` is what to show while the voice is not known. */
export function speakerName(t: T, key: string | null, numbered: boolean, unknown: string = t.speakerOther): string {
  if (key === null) return unknown;
  const { channel, index } = parse(key);
  if (channel === "me") return t.speakerMe;
  if (channel === "room") return t.speakerPerson(index + 1);
  return numbered ? t.speakerParticipant(index + 1) : t.speakerOther;
}

export const SPEAKER_TONES = 5;
/** Colour and shape of a voice: "me", 0 to 4 (they repeat after that), or "none" while unknown. */
export function speakerTone(key: string | null): "me" | "none" | number {
  if (key === null) return "none";
  const { channel, index } = parse(key);
  return channel === "me" ? "me" : index % SPEAKER_TONES;
}
