// Quick spoken practice in the browser: Ignis speaks (speech synthesis) and listens
// (speech recognition, Chrome and Edge). Anywhere else the person types the answer.
import { type Word } from "./sample-data";
import { getWords } from "./insights";

export const DRILL_SIZE = 5;

/** The words to drill: needed but not yet used on their own (stages 1–3), most-needed first. */
export function drillWords(): Word[] {
  return getWords()
    .filter((w) => w.stage >= 1 && w.stage <= 3)
    .sort((a, b) => b.timesNeeded - a.timesNeeded || a.stage - b.stage)
    .slice(0, DRILL_SIZE);
}

/** Model sentences Ignis offers when the person's sentence misses the word. The API will send these. */
const examples: Record<string, string> = {
  postpone: "Can we postpone the review to Monday?",
  spreadsheet: "The numbers are in the spreadsheet.",
  receipt: "I'll send you the receipt today.",
  discount: "They offered us a ten percent discount.",
  renegotiate: "We need to renegotiate the contract.",
  deadline: "The deadline is Friday.",
  invoice: "I sent the invoice yesterday.",
  bottleneck: "Approval is the bottleneck right now.",
};
export const exampleFor = (w: Word) => examples[w.id] ?? `I used ${w.word} in the meeting today.`;

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** True when the answer contains the word or a form of it ("postponed", "invoices"). */
export function saidWord(answer: string, word: string): boolean {
  const a = norm(answer);
  const w = norm(word);
  if (!a) return false;
  if (w.includes(" ")) return a.includes(w);
  const stem = w.length > 5 ? w.slice(0, w.length - 2) : w;
  return a.split(" ").some((tok) => tok.startsWith(stem));
}

// ---- Speaking --------------------------------------------------------------------

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

function voiceFor(lang: string) {
  const all = window.speechSynthesis.getVoices();
  const base = lang.slice(0, 2);
  return (
    all.find((v) => v.lang === lang && /natural|google|online/i.test(v.name)) ??
    all.find((v) => v.lang === lang) ??
    all.find((v) => v.lang.startsWith(base))
  );
}

/** Speaks and resolves when done. Never rejects: a silent browser just shows the text. */
export function speak(text: string, lang = "en-US"): Promise<void> {
  if (!canSpeak()) return Promise.resolve();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const v = voiceFor(lang);
    if (v) u.voice = v;
    u.rate = 0.95;
    // Some browsers never fire `end`: give up after a generous estimate.
    const fallback = setTimeout(resolve, 1800 + text.length * 90);
    u.onend = u.onerror = () => {
      clearTimeout(fallback);
      resolve();
    };
    window.speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

// ---- Listening -------------------------------------------------------------------

type RecognitionResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};
type RecognitionCtor = new () => Recognition;

const Ctor = (): RecognitionCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
export const canListen = () => typeof window !== "undefined" && !!Ctor();

export type ListenEnd = { text: string } | { error: "denied" | "silent" | "failed" };

/** Listens for one answer in English. `onWords` gets the live transcript. Returns a stop function. */
export function listen(onWords: (text: string) => void, onEnd: (r: ListenEnd) => void): () => void {
  const C = Ctor();
  if (!C) {
    onEnd({ error: "failed" });
    return () => {};
  }
  const r = new C();
  r.lang = "en-US";
  r.interimResults = true;
  r.continuous = false;
  let text = "";
  let error: ListenEnd | null = null;
  let stopped = false; // stopped on purpose (answer sent, skipped, left): report nothing
  r.onresult = (e) => {
    text = Array.from(e.results)
      .map((res) => res[0]?.transcript ?? "")
      .join(" ")
      .trim();
    onWords(text);
  };
  r.onerror = (e) => {
    error = {
      error: e.error === "not-allowed" || e.error === "service-not-allowed" ? "denied" : e.error === "no-speech" ? "silent" : "failed",
    };
  };
  r.onend = () => {
    if (!stopped) onEnd(text ? { text } : (error ?? { error: "silent" }));
  };
  r.start();
  return () => {
    stopped = true;
    r.abort();
  };
}
