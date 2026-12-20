// The live meeting card. It floats above every other window through the Document
// Picture-in-Picture API (Chrome and Edge). Elsewhere, or once the person closes that window,
// it docks in the corner of this page instead.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../lib/app-context";
import { getMeetingNow, useIgnis, type LiveMeeting } from "../lib/ignis";
import { liveErrorText } from "../lib/live-errors";
import { acceptHint, askForHint, endMeeting, toggleTranslation } from "../lib/live";
import { hintChoices, visibleHint } from "../lib/live-hint";
import { whyUnavailable, type UnavailableReason } from "../lib/live-translation";
import { matches, shortcutText, useShortcuts } from "../lib/shortcuts";
import type { T } from "../lib/i18n";
import { TranslationPanel } from "./TranslationPanel";
import { FlameMark, type FlameState } from "./IgnisPresence";

type PipApi = { requestWindow(o?: { width?: number; height?: number }): Promise<Window>; window: Window | null };
declare global {
  interface Window {
    documentPictureInPicture?: PipApi;
  }
}

export const canKeepOnTop = () => typeof window !== "undefined" && "documentPictureInPicture" in window;

// ---- The on-top window, shared so a click anywhere (Start meeting, Keep on top) can open it.
let pipWin: Window | null = null;
const pipListeners = new Set<() => void>();
const setPip = (w: Window | null) => {
  pipWin = w;
  pipListeners.forEach((l) => l());
};
const usePipWindow = () =>
  useSyncExternalStore(
    (l) => {
      pipListeners.add(l);
      return () => pipListeners.delete(l);
    },
    () => pipWin,
  );

type Size = { width: number; height: number };
const SMALL: Size = { width: 300, height: 148 };
/** Room for the last turns of the translated conversation. */
const LARGE: Size = { width: 380, height: 340 };
/** The size to go back to when translation is switched off, null while the window is small. */
let sizeBefore: Size | null = null;

/**
 * Grows the on-top window while translation is on and gives the person's size back afterwards. Browsers
 * only allow a resize right after a click or key press inside that window; when there was none (the
 * shortcut was used in the page, or the server changed the state), the next one there does it.
 */
function useWindowSize(win: Window | null, large: boolean) {
  useEffect(() => {
    if (!win || large === !!sizeBefore) return;
    const stop = () => ["click", "keydown"].forEach((e) => win.removeEventListener(e, resize));
    const resize = () => {
      const before = { width: win.innerWidth, height: win.innerHeight };
      const to = large ? { width: Math.max(before.width, LARGE.width), height: Math.max(before.height, LARGE.height) } : sizeBefore!;
      try {
        win.resizeTo(to.width + win.outerWidth - win.innerWidth, to.height + win.outerHeight - win.innerHeight);
      } catch {
        return; // not allowed without a click: wait for one
      }
      sizeBefore = large ? before : null;
      stop();
    };
    ["click", "keydown"].forEach((e) => win.addEventListener(e, resize));
    resize();
    return stop;
  }, [win, large]);
}

/** Opens the always-on-top window. Must run inside a click: browsers only allow it then. */
export async function keepCardOnTop() {
  const api = window.documentPictureInPicture;
  if (!api || pipWin) return;
  try {
    const large = !!getMeetingNow()?.translation.on;
    const w = await api.requestWindow(large ? LARGE : SMALL);
    sizeBefore = large ? SMALL : null;
    // The new window starts blank: give it the app's fonts and styles.
    document.head.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => w.document.head.appendChild(n.cloneNode(true)));
    w.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "dark";
    w.document.documentElement.lang = document.documentElement.lang;
    w.document.title = "Ignis";
    w.document.body.className = "pip-body";
    w.addEventListener("pagehide", () => setPip(null), { once: true });
    setPip(w);
  } catch {
    /* refused (no click, or blocked): the card stays docked in the page */
  }
}

function closeOnTop() {
  pipWin?.close();
  setPip(null);
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s % 60).padStart(2, "0")}`;
};

/** Mounted once in the Shell. Renders the card while a meeting is live. */
export function MeetingLayer() {
  const { theme } = useApp();
  const { meeting } = useIgnis();
  const win = usePipWindow();

  useEffect(() => {
    if (win) win.document.documentElement.dataset.theme = theme;
  }, [win, theme]);

  useEffect(() => {
    if (!meeting) closeOnTop();
  }, [meeting]);

  // Alt+1 uses the main suggestion, Alt+2 and Alt+3 the alternatives, in this page and in the on-top window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-3]$/.test(e.code)) return;
      const m = getMeetingNow();
      const h = m && visibleHint(m, Date.now());
      const choice = h && hintChoices(h)[Number(e.code.slice(5)) - 1];
      if (!h || !choice) return;
      e.preventDefault();
      acceptHint(h.id, choice.suggestion);
    };
    const targets = [window, ...(win ? [win] : [])];
    targets.forEach((w) => w.addEventListener("keydown", onKey));
    return () => targets.forEach((w) => w.removeEventListener("keydown", onKey));
  }, [win]);

  if (!meeting) return null;
  if (win) return createPortal(<LiveCard m={meeting} win={win} />, win.document.body);
  return (
    <div className="live-dock">
      <LiveCard m={meeting} win={null} />
    </div>
  );
}

const icons = {
  translate: (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 5h11M8.5 3v2M12 5c-1 4-4 7-8 9M6 8.5c1.3 2.5 3.5 4.3 6 5.5M12 21l4.5-10L21 21M13.7 17.5h5.6" />
    </svg>
  ),
  hint: (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" />
    </svg>
  ),
  end: (
    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  ),
  pin: (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="14" rx="2" />
      <rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor" stroke="none" />
    </svg>
  ),
};

const reasonText = (t: T, reason: UnavailableReason) =>
  ({
    no_llm: t.translationNoLlm,
    same_language: t.translationSameLanguage,
    time_limit: t.translationTimeLimit,
    disabled: t.translationDisabled,
  })[reason];

/** `win` is the always-on-top window the card is in, null when docked in the page. */
function LiveCard({ m, win }: { m: LiveMeeting; win: Window | null }) {
  const { t, session } = useApp();
  const onTop = !!win;
  const keys = useShortcuts();
  const tr = m.translation;
  const unavailable = whyUnavailable(m, session?.nativeLang);
  const [showReason, setShowReason] = useState(false);
  useWindowSize(win, tr.on || tr.pending === "start");

  const pressTranslate = () => {
    if (unavailable) setShowReason((s) => !s);
    else toggleTranslation();
  };
  // Shortcuts work in this page and in the on-top window.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    onKey.current = (e) => {
      const action = matches(e, keys.translate) ? pressTranslate : matches(e, keys.hint) ? askForHint : null;
      if (!action) return;
      e.preventDefault();
      if (!e.repeat && !(action === askForHint && m.finding)) action();
    };
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current(e);
    const targets = [window, ...(win ? [win] : [])];
    targets.forEach((w) => w.addEventListener("keydown", listen));
    return () => targets.forEach((w) => w.removeEventListener("keydown", listen));
  }, [win]);

  const key = (a: keyof typeof keys) => shortcutText(keys[a], t.shortcutSpace);
  const translateLabel = tr.pending === "start" ? t.liveTranslateStarting : tr.on ? t.liveTranslateOn : t.liveTranslate;
  const now = useNow(1000);
  const shown = visibleHint(m, now);
  const fresh = !!shown && now - shown.shownAt < 3500;
  const flame: FlameState = m.finding ? "thinking" : fresh ? "found" : "listening";
  const pinnable = !onTop && canKeepOnTop();

  return (
    <section className={`live-card ${onTop ? "on-top" : ""} ${tr.on ? "translating" : ""}`} aria-label={t.liveCardLabel}>
      <header className="live-head">
        <FlameMark state={flame} size={16} />
        <p className="live-state" role="status" aria-live="polite">
          {m.phase === "reconnecting" ? t.liveReconnecting : m.phase === "lost" ? t.liveLost : m.finding ? t.thinkingHint : t.liveListening}
        </p>
        <time className="live-time">{clock(now - m.startedAt)}</time>
        {pinnable && (
          <button type="button" className="live-icon" onClick={keepCardOnTop} title={t.keepOnTop}>
            {icons.pin}
            <span className="sr-only">{t.keepOnTop}</span>
          </button>
        )}
        <button
          type="button"
          className={`live-icon ${tr.on && tr.failures > 1 ? "failing" : ""}`}
          aria-pressed={tr.on}
          aria-busy={!!tr.pending}
          aria-disabled={!!unavailable || !!tr.pending || m.phase !== "live"}
          onClick={pressTranslate}
          title={unavailable ? reasonText(t, unavailable) : `${translateLabel} (${key("translate")})`}
        >
          {tr.pending ? <span className="live-spin" aria-hidden="true" /> : icons.translate}
          <span className="sr-only">{unavailable ? `${t.liveTranslate}. ${reasonText(t, unavailable)}` : t.liveTranslate}</span>
        </button>
        <button type="button" className="live-icon" onClick={askForHint} disabled={m.finding} title={`${t.getHint} (${key("hint")})`}>
          {icons.hint}
          <span className="sr-only">{t.getHint}</span>
        </button>
        <button type="button" className="live-icon end" onClick={endMeeting} title={t.endMeeting}>
          {icons.end}
          <span className="sr-only">{t.endMeeting}</span>
        </button>
      </header>

      <div className={`live-word ${tr.on && !shown && !m.finding ? "idle" : ""}`} aria-live="polite">
        {shown ? (
          <div key={shown.id} className={`live-hint ${m.finding ? "dim" : ""}`}>
            {hintChoices(shown).map((c, i) => {
              const used = shown.used === c.suggestion;
              return (
                <button
                  key={c.suggestion}
                  type="button"
                  className={`${i === 0 ? "live-choice main" : "live-choice alt"} ${used ? "used" : ""}`}
                  onClick={() => acceptHint(shown.id, c.suggestion)}
                  aria-pressed={used}
                  disabled={!!shown.used && !used}
                  title={t.hintUseIt(i + 1)}
                >
                  <span className="live-suggestion" lang="en">
                    {c.suggestion}
                  </span>
                  <span className="live-gloss">
                    {c.gloss}
                    {used && <span className="live-used"> ✓ {t.hintUsed}</span>}
                    {i === 0 && shown.trigger === "manual" && <span className="live-asked">{t.liveAsked}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          (m.finding || !tr.on) && <p className="live-empty">{m.finding ? `${t.thinkingHint}…` : t.liveEmpty}</p>
        )}
      </div>

      {tr.on && <TranslationPanel m={m} />}
      <div className="live-notes" role="status">
        {/* Out of time switches off by itself, so it explains itself too. */}
        {unavailable && (showReason || unavailable === "time_limit") && <p className="live-note">{reasonText(t, unavailable)}</p>}
        {tr.on && tr.failures > 0 && <p className="live-note">{t.translationFailed}</p>}
        {tr.on && tr.limited && <p className="live-note">{t.translationLimited}</p>}
      </div>

      {m.error && m.error !== "hints_unavailable" && (
        <p className="live-note" role="alert">
          {liveErrorText(t, m.error)}
        </p>
      )}
      {!onTop && !canKeepOnTop() && <p className="live-note">{t.keepOnTopUnsupported}</p>}
    </section>
  );
}
