// The translated conversation inside the live card (#98): one line per turn, the speaker first.
// What is being said is dimmed and fills in; when the server confirms it, the same row takes the final text.
// Renders are not batched with requestAnimationFrame on purpose: during a call this page is usually in
// the background, where animation frames stop and the always-on-top card would freeze.
import { memo, useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../lib/app-context";
import type { LiveMeeting } from "../lib/ignis";
import { isTranslated, type Turn } from "../lib/live-translation";
import { hasVoices, speakerName } from "../lib/speakers";
import { SpeakerTag } from "./SpeakerTag";

const ORIGINAL_KEY = "ignis.translationOriginal";
const loadOriginal = () => {
  try {
    return localStorage.getItem(ORIGINAL_KEY) !== "off";
  } catch {
    return true;
  }
};

/** The text a turn stands for: its translation, or the original when there is none. */
const textOf = (x: Turn) => x.translation || x.original;

export function TranslationPanel({ m }: { m: LiveMeeting }) {
  const { t } = useApp();
  const { turns, direction } = m.translation;
  const [showOriginal, setShowOriginal] = useState(loadOriginal);
  const [atEnd, setAtEnd] = useState(true);
  const [copied, setCopied] = useState<{ what: string; ok: boolean } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const follow = useRef(true);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [turns, showOriginal]);

  const numbered = hasVoices(turns, m.diarization);
  const nameOf = (x: Turn) => speakerName(t, x.speakerKey, numbered, x.status === "live" ? "…" : undefined);
  const line = (x: Turn) => `${nameOf(x)}: ${textOf(x)}`;

  // The card may live in its own window: the clipboard only accepts writes from the window in focus.
  async function copy(what: string, text: string, from: HTMLElement) {
    let ok = true;
    try {
      await (from.ownerDocument.defaultView ?? window).navigator.clipboard.writeText(text);
    } catch {
      ok = false;
    }
    setCopied({ what, ok });
  }
  // One stable function for every row, so a new draft only renders its own row.
  const copyRow = useRef<(x: Turn, from: HTMLElement) => void>(() => {});
  useLayoutEffect(() => {
    copyRow.current = (x, from) => void copy(x.key, line(x), from);
  });
  const [onCopy] = useState(() => (x: Turn, from: HTMLElement) => copyRow.current(x, from));

  // Screen readers hear a turn once, when its text is final, never the drafts.
  const done = turns.filter((x) => x.status === "final" && (x.translated || x.failed || !isTranslated(x.speaker, direction)));

  return (
    <section className="tr-panel" aria-label={t.translationPanelLabel}>
      <div className="tr-tools">
        <button
          type="button"
          className="tr-tool"
          aria-pressed={showOriginal}
          onClick={() => {
            try {
              localStorage.setItem(ORIGINAL_KEY, showOriginal ? "off" : "on");
            } catch {
              /* storage unavailable: lasts until the card closes */
            }
            setShowOriginal(!showOriginal);
          }}
        >
          {t.showOriginal}
        </button>
        <button
          type="button"
          className="tr-tool"
          disabled={turns.length === 0}
          onClick={(e) => void copy("all", turns.filter(textOf).map(line).join("\n"), e.currentTarget)}
        >
          {copied?.what === "all" && copied.ok ? t.copied : t.copyAll}
        </button>
      </div>
      {copied && !copied.ok && (
        <p className="live-note" role="alert">
          {t.copyFailed}
        </p>
      )}
      {turns.length === 0 ? (
        <p className="live-empty">{t.translationEmpty}</p>
      ) : (
        <div className="tr-scroll">
          <ol
            ref={list}
            className="tr-list"
            tabIndex={0}
            aria-label={t.translationPanelLabel}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
              setAtEnd(follow.current);
            }}
          >
            {turns.map((x) => (
              <TurnRow
                key={x.key}
                x={x}
                name={nameOf(x)}
                expects={isTranslated(x.speaker, direction)}
                meetingLang={m.lang}
                showOriginal={showOriginal}
                copied={copied?.what === x.key && copied.ok}
                onCopy={onCopy}
              />
            ))}
          </ol>
          {!atEnd && (
            <button
              type="button"
              className="tr-jump"
              onClick={() => {
                follow.current = true;
                if (list.current) list.current.scrollTop = list.current.scrollHeight;
                list.current?.focus();
              }}
            >
              {t.jumpToEnd} ↓
            </button>
          )}
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {done.slice(-3).map((x) => (
          <p key={x.key}>{line(x)}</p>
        ))}
      </div>
    </section>
  );
}

const TurnRow = memo(function TurnRow({
  x,
  name,
  expects,
  meetingLang,
  showOriginal,
  copied,
  onCopy,
}: {
  x: Turn;
  name: string;
  expects: boolean;
  meetingLang: "en" | "pt";
  showOriginal: boolean;
  copied: boolean;
  onCopy: (x: Turn, from: HTMLElement) => void;
}) {
  const { t } = useApp();
  // While a translation is on its way the row keeps its place with "…"; without one, the original is the text.
  const waiting = expects && !x.translation && !x.failed && x.status !== "cut";
  const translated = expects && !!x.translation;
  const stable = x.translated ? x.translation.length : x.stableChars;
  const others = x.speaker === "others";
  return (
    <li className="tr-turn">
      <p className="tr-text">
        <SpeakerTag name={`${name}:`} speakerKey={x.speakerKey} />{" "}
        {waiting ? (
          <span className="tr-draft">…</span>
        ) : translated ? (
          <span lang={others ? (meetingLang === "en" ? "pt" : "en") : undefined}>
            {x.translation.slice(0, stable)}
            {stable < x.translation.length && <span className="tr-draft">{x.translation.slice(stable)}</span>}
          </span>
        ) : (
          <span className={x.status === "final" ? undefined : "tr-draft"} lang={others ? meetingLang : undefined}>
            {x.original}
          </span>
        )}
      </p>
      {showOriginal && (waiting || translated) && x.original && (
        <p className="tr-original" lang={others ? meetingLang : undefined}>
          {x.original}
        </p>
      )}
      {x.failed && <p className="tr-original">{t.translationFailed}</p>}
      {x.status !== "live" && (
        <button type="button" className="tr-copy" onClick={(e) => onCopy(x, e.currentTarget)} title={t.copyTurn}>
          {copied ? (
            <span aria-hidden="true">✓</span>
          ) : (
            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="8" y="8" width="13" height="13" rx="2" />
              <path d="M16 8V3H3v13h5" />
            </svg>
          )}
          <span className="sr-only">{copied ? t.copied : t.copyTurn}</span>
        </button>
      )}
    </li>
  );
});
