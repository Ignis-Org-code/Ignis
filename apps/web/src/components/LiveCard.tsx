// The live meeting card. It floats above every other window through the Document
// Picture-in-Picture API (Chrome and Edge). Elsewhere, or once the person closes that window,
// it docks in the corner of this page instead.
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../lib/app-context";
import { useIgnis, type LiveMeeting } from "../lib/ignis";
import { liveErrorText } from "../lib/live-errors";
import { askForHint, endMeeting } from "../lib/live";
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
    const w = await api.requestWindow({ width: 300, height: 112 });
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
  const latest = m.hints[m.hints.length - 1];
  const fresh = !!latest && now - (m.startedAt + latest.atMs) < 3500;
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

      <div className="live-word">
        {latest ? (
          <p key={latest.id} className={`live-hint ${m.finding ? "dim" : ""}`}>
            <span className="live-suggestion" lang="en">
              {latest.suggestion}
            </span>
            <span className="live-gloss">
              {latest.gloss}
              {latest.trigger === "manual" && <span className="live-asked">{t.liveAsked}</span>}
            </span>
          </p>
        ) : (
          <p className="live-empty">{m.finding ? "" : t.liveEmpty}</p>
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
