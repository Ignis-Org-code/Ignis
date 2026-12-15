// The live meeting card. It floats above every other window through the Document
// Picture-in-Picture API (Chrome and Edge). Elsewhere, or once the person closes that window,
// it docks in the corner of this page instead.
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../lib/app-context";
import { getMeetingNow, useIgnis, type LiveMeeting } from "../lib/ignis";
import { liveErrorText } from "../lib/live-errors";
import { acceptHint, askForHint, endMeeting } from "../lib/live";
import { hintChoices, visibleHint } from "../lib/live-hint";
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

/** Opens the always-on-top window. Must run inside a click: browsers only allow it then. */
export async function keepCardOnTop() {
  const api = window.documentPictureInPicture;
  if (!api || pipWin) return;
  try {
    const w = await api.requestWindow({ width: 300, height: 148 });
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
  if (win) return createPortal(<LiveCard m={meeting} onTop />, win.document.body);
  return (
    <div className="live-dock">
      <LiveCard m={meeting} onTop={false} />
    </div>
  );
}

const icons = {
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

function LiveCard({ m, onTop }: { m: LiveMeeting; onTop: boolean }) {
  const { t } = useApp();
  const now = useNow(1000);
  const shown = visibleHint(m, now);
  const fresh = !!shown && now - shown.shownAt < 3500;
  const flame: FlameState = m.finding ? "thinking" : fresh ? "found" : "listening";
  const pinnable = !onTop && canKeepOnTop();

  return (
    <section className={`live-card ${onTop ? "on-top" : ""}`} aria-label={t.liveCardLabel}>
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
        <button type="button" className="live-icon" onClick={askForHint} disabled={m.finding} title={t.getHint}>
          {icons.hint}
          <span className="sr-only">{t.getHint}</span>
        </button>
        <button type="button" className="live-icon end" onClick={endMeeting} title={t.endMeeting}>
          {icons.end}
          <span className="sr-only">{t.endMeeting}</span>
        </button>
      </header>

      <div className="live-word" aria-live="polite">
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
          <p className="live-empty">{m.finding ? `${t.thinkingHint}…` : t.liveEmpty}</p>
        )}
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
