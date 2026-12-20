import type { Llm, LlmError, LlmUsage } from "../llm/client.js";
import { languageName } from "./hints.js";

// Live translation (#93): turns the speech-service's partials into a translated draft that follows the
// person, one sentence at a time. A finished sentence is translated once and locked; only the open one
// changes on screen. When the speech is confirmed, what did not change is reused and the rest is
// translated again. One call at a time per utterance. The texts are private speech: never log them.

export type Lang = "en" | "pt";
export type TranslateParams = {
  /** Words the open sentence needs before it is worth a call (or a final punctuation mark). */
  minWords: number;
  /** Quiet time after the last change before calling... */
  calmMs: number;
  /** ...and the least time between two calls of one utterance. Also the longest a change waits for quiet. */
  intervalMs: number;
  /** A sentence this long without punctuation is locked anyway, at a comma when there is one. */
  lockWords: number;
  /** How many translated sentences of the meeting go along, to keep terms and gender consistent. */
  contextSize: number;
  timeoutMs: number;
};
export const TRANSLATE_DEFAULTS: TranslateParams = {
  minWords: 3,
  calmMs: 300,
  intervalMs: 800,
  lockWords: 18,
  contextSize: 3,
  timeoutMs: 10_000,
};

type Pair = { src: string; out: string };
type Where = { utterance: string; speakerKey: string | null };
export type Source = Where & { from: Lang; to: Lang; text: string };

export type TranslatorEvents = {
  /** Replaces the previous draft of the utterance. The first `stableChars` characters will not change. */
  draft: (d: Where & { text: string; stableChars: number }) => void;
  /**
   * Latency of one call. Safe to log: ids and times only. `firstMs` and `ms` count from the call;
   * `waitedMs` is how long the oldest of its words had been waiting for it.
   */
  timing?: (x: { utterance: string; kind: "draft" | "final"; waitedMs: number; firstMs: number; ms: number }) => void;
  /** A confirmed line was translated, `ms` after it was confirmed (0 when the draft was reused). */
  lineReady?: (x: { utterance: string; ms: number; chars: number }) => void;
  /** A draft call failed. The next one tries again, so this is for the log, not for the person. */
  draftFailed?: (x: { utterance: string; code: string }) => void;
};

/** Counts calls and may hold drafts back (live/meter.ts). Finished sentences and confirmed lines always go. */
export type CallMeter = {
  mayDraft: () => boolean;
  callStarted: () => void;
  callEnded: () => void;
  used: (u: LlmUsage) => void;
};

export type Translator = {
  /** The words heard so far in an utterance. */
  partial: (s: Source) => void;
  /** The utterance was confirmed: cancels its draft call. What was translated is kept for `final`. */
  confirm: (utterance: string) => void;
  /** Translates a confirmed segment. Throws a typed LlmError; null when translation was switched off meanwhile. */
  final: (s: Source) => Promise<string | null>;
  /** No more drafts (the socket is gone or the meeting is ending). Confirmed segments still finish. */
  stopDrafts: () => void;
  /** Switched off: cancels everything in flight. */
  stop: () => void;
};

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);
const ABBREVIATION = /^(mr|mrs|ms|dr|dra|sr|sra|st|vs|prof|e\.g|i\.e|p\.ex|[a-z])\.$/i;
const endsSentence = (word: string) => /[.?!]["'”)\]]*$/.test(word) && !/\.\.\.["'”)\]]*$/.test(word) && !ABBREVIATION.test(word);

/** Cuts speech into finished sentences and the one still open. A sentence only counts as finished once more words follow it. */
export function splitSentences(text: string, lockWords = TRANSLATE_DEFAULTS.lockWords): { done: string[]; open: string } {
  const done: string[] = [];
  let cur: string[] = [];
  const words = wordsOf(text);
  words.forEach((word, i) => {
    if (cur.length >= lockWords) {
      // No punctuation for too long: cut after the last comma, unless that leaves a fragment.
      const comma = cur.findLastIndex((w) => w.endsWith(","));
      const at = comma >= Math.floor(lockWords / 3) ? comma + 1 : cur.length;
      done.push(cur.slice(0, at).join(" "));
      cur = cur.slice(at);
    }
    cur.push(word);
    if (endsSentence(word) && i < words.length - 1) {
      done.push(cur.join(" "));
      cur = [];
    }
  });
  return { done, open: cur.join(" ") };
}

/** Speech goes between tags, so it must not be able to close them. */
const inert = (text: string) => text.replace(/</g, "‹").replace(/>/g, "›");

export function buildTranslateInput(args: { text: string; context: Pair[]; draft?: string }): string {
  const context = args.context.map((p) => `${inert(p.src)} => ${inert(p.out)}`).join("\n");
  return [
    context && `<contexto>\n${context}\n</contexto>`,
    args.draft && `<rascunho>${inert(args.draft)}</rascunho>`,
    `<fala>${inert(args.text)}</fala>`,
  ]
    .filter(Boolean)
    .join("\n");
}

type Utterance = {
  source: Source;
  locked: Pair[];
  lockedWords: number;
  /** The last complete translation of the open sentence. */
  draft: Pair | null;
  /** What the last call was about, so an unchanged text is not sent twice. */
  tried: string | null;
  running: AbortController | null;
  timer?: ReturnType<typeof setTimeout>;
  lastCallAt: number;
  changedAt: number;
  /** When the oldest words not yet sent were heard. Only for measuring. */
  heardAt: number | null;
  /** Since when there is something worth a call that has not been sent. */
  pendingSince: number | null;
  failures: number;
  confirmed: boolean;
};
/** Confirmed utterances kept so that their translation can be reused by `final`. */
const KEEP_UTTERANCES = 12;

export function createTranslator(deps: {
  llm: Llm;
  on: TranslatorEvents;
  meter?: CallMeter;
  params?: Partial<TranslateParams>;
}): Translator {
  const { llm, on, meter } = deps;
  const p = { ...TRANSLATE_DEFAULTS, ...deps.params };
  const utterances = new Map<string, Utterance>();
  /** Per source language, so that "both" does not mix translations in opposite directions. */
  const history: Record<Lang, Pair[]> = { en: [], pt: [] };
  const all = new AbortController();
  let drafting = true;

  async function call(
    kind: "draft" | "final",
    s: Source,
    text: string,
    extra: { context: Pair[]; heardAt: number; draft?: string; signal: AbortSignal; onText?: (soFar: string) => void },
  ): Promise<string> {
    const t0 = Date.now();
    let firstMs = -1;
    let out = "";
    const stream = llm.stream({
      tier: "fast",
      prompt: "translate.v1",
      vars: { from: languageName(s.from), to: languageName(s.to), code: s.to },
      input: buildTranslateInput({ text, context: extra.context.slice(-p.contextSize), draft: extra.draft }),
      maxTokens: 1000,
      timeoutMs: p.timeoutMs,
      signal: extra.signal,
      ...(meter && { onUsage: meter.used }),
    });
    meter?.callStarted();
    try {
      for await (const chunk of stream) {
        if (firstMs < 0) firstMs = Date.now() - t0;
        out += chunk;
        extra.onText?.(out.trim());
      }
    } finally {
      meter?.callEnded();
    }
    on.timing?.({ utterance: s.utterance, kind, waitedMs: t0 - extra.heardAt, firstMs, ms: Date.now() - t0 });
    return out.trim();
  }

  const emit = (u: Utterance, open: string) => {
    const stable = u.locked
      .map((x) => x.out)
      .filter(Boolean)
      .join(" ");
    const text = [stable, open].filter(Boolean).join(" ");
    if (text) on.draft({ utterance: u.source.utterance, speakerKey: u.source.speakerKey, text, stableChars: stable.length });
  };
  const lock = (u: Utterance, pair: Pair) => {
    u.locked.push(pair);
    u.lockedWords += wordsOf(pair.src).length;
    u.draft = null;
    u.tried = null;
    emit(u, "");
  };

  /** The next thing to translate: a finished sentence to lock, or else the open one. */
  function next(u: Utterance): { src: string; locks: boolean } | null {
    // Counted in words: the service may still rewrite earlier ones, and what is locked does not change.
    const rest = wordsOf(u.source.text).slice(u.lockedWords).join(" ");
    const { done, open } = splitSentences(rest, p.lockWords);
    if (done[0]) return { src: done[0], locks: true };
    const enough = wordsOf(open).length >= p.minWords || (open !== "" && endsSentence(open.split(" ").at(-1)!));
    return enough ? { src: open, locks: false } : null;
  }

  function pump(u: Utterance) {
    clearTimeout(u.timer);
    if (!drafting || u.confirmed || u.running) return;
    const unit = next(u);
    if (!unit) return void (u.heardAt = null); // too few words yet: nobody is waiting for a draft
    if (unit.locks && u.draft?.src === unit.src) {
      lock(u, u.draft); // already translated as it stands
      return pump(u);
    }
    if (!unit.locks && u.tried === unit.src) return void (u.heardAt = null);
    if (!unit.locks && meter && !meter.mayDraft()) return void (u.heardAt = null);
    const now = Date.now();
    u.pendingSince ??= now;
    const gap = p.intervalMs * 2 ** Math.min(u.failures, 4);
    // Someone who never pauses would never be quiet for `calmMs`: a change waits at most one interval.
    const calm = unit.locks ? now : Math.min(u.changedAt + p.calmMs, u.pendingSince + p.intervalMs);
    const due = Math.max(u.lastCallAt + gap, calm);
    if (due > now) u.timer = setTimeout(() => pump(u), due - now);
    else void run(u, unit);
  }

  async function run(u: Utterance, unit: { src: string; locks: boolean }) {
    const abort = (u.running = new AbortController());
    u.lastCallAt = Date.now();
    u.pendingSince = null;
    u.tried = unit.src;
    const heardAt = u.heardAt ?? u.lastCallAt;
    u.heardAt = null;
    const shown = u.draft?.out ?? "";
    try {
      const out = await call("draft", u.source, unit.src, {
        context: [...history[u.source.from], ...u.locked],
        heardAt,
        draft: shown || undefined,
        signal: AbortSignal.any([abort.signal, all.signal]),
        // A new version only takes over once it is as long as the one on screen: text never shrinks and regrows.
        onText: (soFar) => !abort.signal.aborted && soFar.length >= shown.length && emit(u, soFar),
      });
      if (abort.signal.aborted) return;
      u.failures = 0;
      const pair = { src: unit.src, out };
      if (unit.locks) lock(u, pair);
      else {
        u.draft = pair;
        emit(u, out);
      }
    } catch (err) {
      if (abort.signal.aborted || all.signal.aborted) return;
      u.failures++;
      on.draftFailed?.({ utterance: u.source.utterance, code: (err as LlmError).code ?? (err as Error).name });
    } finally {
      u.running = null;
    }
    pump(u);
  }

  const halt = (u: Utterance) => {
    clearTimeout(u.timer);
    u.running?.abort();
  };

  return {
    partial(s) {
      if (!drafting || all.signal.aborted) return;
      const now = Date.now();
      let u = utterances.get(s.utterance);
      if (!u) {
        u = {
          source: s,
          locked: [],
          lockedWords: 0,
          draft: null,
          tried: null,
          running: null,
          lastCallAt: -Infinity,
          changedAt: now,
          heardAt: now,
          pendingSince: null,
          failures: 0,
          confirmed: false,
        };
        utterances.set(s.utterance, u);
        for (const [id, old] of utterances) {
          if (utterances.size <= KEEP_UTTERANCES) break;
          if (old.confirmed) utterances.delete(id);
        }
      } else if (u.source.text !== s.text) {
        u.changedAt = now;
        u.heardAt ??= now;
      }
      u.source = s;
      pump(u);
    },

    confirm(utterance) {
      const u = utterances.get(utterance);
      if (!u) return;
      u.confirmed = true;
      halt(u);
    },

    async final(s) {
      if (all.signal.aborted) return null;
      const heardAt = Date.now();
      const u = utterances.get(s.utterance);
      const known = new Map([...(u?.locked ?? []), ...(u?.draft ? [u.draft] : [])].map((x) => [x.src, x.out]));
      const { done, open } = splitSentences(s.text, p.lockWords);
      // Sentences that changed and sit together go in one call: cheaper, and they read better together.
      const parts: Array<{ src: string; out?: string }> = [];
      for (const src of [...done, open].filter(Boolean)) {
        const out = known.get(src);
        const last = parts.at(-1);
        if (out === undefined && last && last.out === undefined) last.src += ` ${src}`;
        else parts.push({ src, out });
      }
      const past = history[s.from];
      const context = past.slice();
      const result: Pair[] = [];
      try {
        for (const part of parts) {
          const out = part.out ?? (await call("final", s, part.src, { context: [...context, ...result], heardAt, signal: all.signal }));
          result.push({ src: part.src, out });
        }
      } catch (err) {
        if (all.signal.aborted) return null;
        throw err;
      }
      if (all.signal.aborted) return null;
      on.lineReady?.({ utterance: s.utterance, ms: Date.now() - heardAt, chars: s.text.length });
      past.push(...result);
      past.splice(0, Math.max(0, past.length - p.contextSize));
      return result
        .map((x) => x.out)
        .filter(Boolean)
        .join(" ");
    },

    stopDrafts() {
      drafting = false;
      utterances.forEach(halt);
    },

    stop() {
      drafting = false;
      utterances.forEach(halt);
      all.abort();
    },
  };
}
