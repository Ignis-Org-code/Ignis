import type { Llm } from "../llm/client.js";

// Live translation (plan: docs/traducao-ao-vivo.md, section 7). The text shown to the person has to
// appear WHILE someone is still talking, without flicker and without one model call per word.
//
// Each utterance (what one channel says between two confirmations) keeps:
//   - locked chunks: finished sentences (or 18 words without punctuation), translated once, never changed
//   - the open tail: the sentence being said, re-translated as it grows, streamed to the client
// A call is made at most every `minIntervalMs` per utterance, after `quietMs` of calm, one at a time.
// When the provider confirms the speech, `final()` translates what is not already locked.
//
// The conversation text goes to the model and back to the client only: it is never logged.

export type Lang = "en" | "pt";
export type LangPair = { source: Lang; target: Lang };

export type TranslatorConfig = {
  /** The open sentence needs this many words before it is worth a call. */
  minWords: number;
  /** Wait this long without a change before calling (the speech is still arriving). */
  quietMs: number;
  /** At most one call per utterance in this time. */
  minIntervalMs: number;
  /** Never wait longer than this for calm while text keeps changing. */
  maxWaitMs: number;
  /** A sentence this long without punctuation is cut and its beginning locked. */
  lockWords: number;
  /** Translated sentences of the meeting sent to the model so terms and gender stay consistent. */
  contextSize: number;
  /** Calls in flight across all utterances. */
  maxConcurrent: number;
  /** The client gets a partial at most this often while the model writes. */
  emitEveryMs: number;
  /** Give up on a call that has not finished in this time. A normal one takes about a second. */
  timeoutMs: number;
};

export const DEFAULT_TRANSLATOR: TranslatorConfig = {
  minWords: 3,
  quietMs: 300,
  minIntervalMs: 800,
  maxWaitMs: 1500,
  lockWords: 18,
  contextSize: 3,
  maxConcurrent: 4,
  emitEveryMs: 80,
  timeoutMs: 5000,
};

export type TranslationPartial = {
  utterance: string;
  speakerKey: string | null;
  /** Everything translated so far for this utterance (replaces the previous partial). */
  text: string;
  /** How many characters from the start will not change any more. */
  stableChars: number;
};

export type TranslatorHandlers = {
  onPartial: (p: TranslationPartial) => void;
  /** A call failed. The utterance keeps going; the next change tries again. */
  onError: (utterance: string, code: string) => void;
};

// ---------- text helpers (pure) ----------

const LANG_NAME: Record<Lang, string> = { en: "inglês", pt: "português do Brasil" };
export const words = (text: string) => text.split(/\s+/).filter(Boolean);
const tokenKey = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export const normalize = (text: string) => words(text).map(tokenKey).filter(Boolean).join(" ");
const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "drs", "sr", "sra", "jr", "vs", "eg", "ie", "prof", "st"]);
const endsSentence = (token: string) => /[.!?…]["')\]]*$/.test(token) && !(token.endsWith(".") && ABBREVIATIONS.has(tokenKey(token)));

/**
 * Cuts `text` into finished chunks, which can be locked, and the open rest. A sentence is finished when
 * more words follow it; a run of `lockWords` words without an end is cut at its last comma (or just before
 * the final three words) so a long monologue does not grow one huge call.
 */
export function splitChunks(text: string, lockWords = DEFAULT_TRANSLATOR.lockWords): { closed: string[][]; open: string[] } {
  const tokens = words(text);
  const closed: string[][] = [];
  let start = 0;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (endsSentence(tokens[i]!)) {
      closed.push(tokens.slice(start, i + 1));
      start = i + 1;
    }
  }
  let open = tokens.slice(start);
  while (open.length >= lockWords) {
    let cut = -1;
    for (let i = Math.min(lockWords, open.length) - 1; i >= 4; i--) {
      if (/[,;:]$/.test(open[i]!)) {
        cut = i + 1;
        break;
      }
    }
    if (cut < 0) cut = lockWords - 3;
    closed.push(open.slice(0, cut));
    open = open.slice(cut);
  }
  return { closed, open };
}

/** Every sentence of a finished utterance (no "more words must follow" rule). */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  for (const t of words(text)) {
    cur.push(t);
    if (endsSentence(t)) {
      out.push(cur.join(" "));
      cur = [];
    }
  }
  if (cur.length) out.push(cur.join(" "));
  return out;
}

// ---------- the translator ----------

type Locked = { src: string[]; dst: string };
type Utterance = {
  id: string;
  speakerKey: string | null;
  lang: LangPair;
  text: string;
  locked: Locked[];
  /** Source of the tail last sent, and the translation we got for it. */
  sentTail: string;
  draft: string;
  lastSentAt: number;
  dirtySince: number;
  /** Characters of the tail translation on screen: a new call shows nothing until it has caught up. */
  shownLen: number;
  /** Consecutive failures, and when the next try is allowed. */
  failures: number;
  retryAt: number;
  timer?: ReturnType<typeof setTimeout>;
  abort?: AbortController;
  running: boolean;
  dead: boolean;
};

export function createTranslator(deps: { llm: Llm; handlers: TranslatorHandlers; config?: Partial<TranslatorConfig> }) {
  const cfg = { ...DEFAULT_TRANSLATOR, ...deps.config };
  const states = new Map<string, Utterance>();
  const history: Array<{ src: string; dst: string }> = [];
  const cache = new Map<string, string>();
  let inFlight = 0;
  let stopped = false;
  const master = new AbortController(); // cancels `final` calls on stop()

  const keyOf = (lang: LangPair, src: string) => `${lang.source}>${lang.target}|${normalize(src)}`;
  const remember = (lang: LangPair, src: string, dst: string) => {
    cache.set(keyOf(lang, src), dst);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    history.push({ src, dst });
    while (history.length > cfg.contextSize) history.shift();
  };

  /** One model call. Resolves with the translation; `onText` sees the text as it grows. */
  async function call(lang: LangPair, src: string, opts: { draft?: string; signal?: AbortSignal; onText?: (text: string) => void }) {
    const parts: string[] = [];
    if (history.length) parts.push(`<contexto>\n${history.map((h) => `${h.src} => ${h.dst}`).join("\n")}\n</contexto>`);
    if (opts.draft) parts.push(`<rascunho_anterior>${opts.draft}</rascunho_anterior>`);
    parts.push(`<fala>${src}</fala>`);
    inFlight++;
    try {
      // A call that never answers (a stalled connection) is retried once, but only while nothing has
      // been received: after the first piece, a retry would repeat text that is already on screen.
      for (let attempt = 1; ; attempt++) {
        let acc = "";
        try {
          for await (const piece of deps.llm.stream({
            tier: "fast",
            prompt: "translate.v1",
            vars: { source: LANG_NAME[lang.source], target: LANG_NAME[lang.target] },
            input: parts.join("\n"),
            maxTokens: 600,
            signal: opts.signal,
            timeoutMs: cfg.timeoutMs,
          })) {
            acc += piece;
            opts.onText?.(acc);
          }
          return acc.trim();
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (attempt >= 2 || acc || opts.signal?.aborted || code === "aborted" || code === "refused") throw err;
        }
      }
    } finally {
      inFlight--;
    }
  }

  const kill = (u: Utterance) => {
    u.dead = true;
    clearTimeout(u.timer);
    u.abort?.abort();
    states.delete(u.id);
  };

  /** Drops locked chunks that the speech service has since rewritten. */
  function reconcile(u: Utterance) {
    const tokens = words(u.text);
    let at = 0;
    const kept: Locked[] = [];
    for (const l of u.locked) {
      const same = l.src.every((t, i) => tokenKey(tokens[at + i] ?? "") === tokenKey(t));
      if (!same || at + l.src.length > tokens.length) break;
      kept.push(l);
      at += l.src.length;
    }
    u.locked = kept;
    return tokens.slice(at);
  }

  const plan = (u: Utterance) => {
    const rest = reconcile(u);
    const { closed, open } = splitChunks(rest.join(" "), cfg.lockWords);
    const tail = open.join(" ");
    const ready = open.length >= cfg.minWords || (open.length > 0 && endsSentence(open.at(-1)!));
    return { chunk: closed[0], tail, work: closed.length > 0 || (ready && tail !== u.sentTail) };
  };

  function schedule(u: Utterance) {
    if (u.dead || stopped || u.running) return;
    const { chunk, work } = plan(u);
    if (!work) return;
    const now = Date.now();
    u.dirtySince ||= now;
    // A finished sentence is locked at once; the open one waits for a pause, but not for ever.
    let delay = chunk ? 0 : Math.max(cfg.quietMs, cfg.minIntervalMs - (now - u.lastSentAt));
    delay = Math.max(delay, u.retryAt - now); // after a failure, wait before asking again
    delay = Math.min(delay, Math.max(0, u.dirtySince + cfg.maxWaitMs - now));
    if (inFlight >= cfg.maxConcurrent) delay = Math.max(delay, cfg.minIntervalMs);
    clearTimeout(u.timer);
    u.timer = setTimeout(() => void run(u), delay);
  }

  const shown = (u: Utterance, tail: string) => {
    const stable = u.locked.map((l) => l.dst).join(" ");
    return { text: [stable, tail].filter(Boolean).join(" "), stableChars: stable.length };
  };

  async function run(u: Utterance) {
    if (u.dead || stopped || u.running) return;
    const { chunk, tail, work } = plan(u);
    if (!work) return;
    if (inFlight >= cfg.maxConcurrent) {
      u.timer = setTimeout(() => void run(u), cfg.minIntervalMs); // other utterances are using every slot
      return;
    }
    u.running = true;
    u.dirtySince = 0;
    u.abort = new AbortController();
    const { signal } = u.abort;
    try {
      if (chunk) {
        // Lock the oldest finished chunk. Nothing is shown until the tail call: the screen keeps the last draft.
        const dst = await call(u.lang, chunk.join(" "), { signal });
        if (u.dead) return;
        u.locked.push({ src: chunk, dst });
        remember(u.lang, chunk.join(" "), dst);
        u.sentTail = "";
        u.draft = "";
        u.failures = 0;
      } else {
        const growing = u.sentTail && normalize(tail).startsWith(normalize(u.sentTail));
        let lastEmit = 0;
        u.lastSentAt = Date.now();
        const dst = await call(u.lang, tail, {
          signal,
          draft: growing ? u.draft : undefined,
          onText(acc) {
            const now = Date.now();
            if (u.dead || now - lastEmit < cfg.emitEveryMs) return;
            // A new call starts from nothing: keep the earlier draft on screen until this one has passed it.
            if (acc.trim().length < u.shownLen) return;
            lastEmit = now;
            u.shownLen = acc.trim().length;
            deps.handlers.onPartial({ utterance: u.id, speakerKey: u.speakerKey, ...shown(u, acc.trim()) });
          },
        });
        if (u.dead) return;
        u.sentTail = tail;
        u.draft = dst;
        u.shownLen = dst.length;
        u.failures = 0;
        deps.handlers.onPartial({ utterance: u.id, speakerKey: u.speakerKey, ...shown(u, dst) });
      }
    } catch (err) {
      if (u.dead || (err as { code?: string }).code === "aborted") return;
      deps.handlers.onError(u.id, (err as { code?: string }).code ?? "request_failed");
      u.failures++;
      u.retryAt = Date.now() + Math.min(5000, 500 * 2 ** u.failures); // 1 s, 2 s, 4 s, 5 s...
      if (chunk) {
        // A chunk that keeps failing must not block the rest of the sentence: skip it. The final translation redoes it.
        if (u.failures >= 3) {
          u.locked.push({ src: chunk, dst: "" });
          u.failures = 0;
        }
      } else u.sentTail = tail; // the next change to the text tries again
    } finally {
      u.running = false;
      u.abort = undefined;
      if (!u.dead) schedule(u);
    }
  }

  return {
    /** The speech service's latest guess for an utterance in progress. */
    partial(utterance: string, speakerKey: string | null, text: string, lang: LangPair) {
      if (stopped) return;
      let u = states.get(utterance);
      if (!u) {
        u = {
          id: utterance,
          speakerKey,
          lang,
          text,
          locked: [],
          sentTail: "",
          draft: "",
          lastSentAt: 0,
          dirtySince: 0,
          shownLen: 0,
          failures: 0,
          retryAt: 0,
          running: false,
          dead: false,
        };
        states.set(utterance, u);
      }
      u.speakerKey = speakerKey;
      u.lang = lang;
      u.text = text;
      schedule(u);
    },

    /**
     * The speech service confirmed `text`. Stops the draft for that utterance and returns the final
     * translation, reusing every sentence already translated. Throws LlmError when the model fails.
     */
    async final(utterance: string, text: string, lang: LangPair): Promise<string> {
      const u = states.get(utterance);
      if (u) kill(u);
      const out = await Promise.all(
        sentencesOf(text).map(async (sentence) => {
          const hit = cache.get(keyOf(lang, sentence));
          if (hit !== undefined) return hit;
          const dst = await call(lang, sentence, { signal: master.signal });
          remember(lang, sentence, dst);
          return dst;
        }),
      );
      return out.filter(Boolean).join(" ");
    },

    /** Forget a draft without translating (the utterance was not worth translating, or the feature was switched off). */
    forget(utterance: string) {
      const u = states.get(utterance);
      if (u) kill(u);
    },

    /** Cancel everything in flight. The translator cannot be used again. */
    stop() {
      stopped = true;
      master.abort();
      for (const u of [...states.values()]) kill(u);
    },
  };
}
