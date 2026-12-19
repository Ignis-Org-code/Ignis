// Join a room: starts Ignis for a meeting. The live card opens on top of the call and the words
// show up here as they are said.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../lib/app-context";
import { useIgnis, type LiveMeeting } from "../lib/ignis";
import { watchMeeting } from "../lib/watch";
import { CaptureError } from "../lib/capture";
import { liveErrorText } from "../lib/live-errors";
import { isUnreachable } from "../lib/http";
import { endMeeting, grabTabAudio, listMics, preferredMic, reopenMic, setPreferredMic, shareTabAgain, startLiveMeeting } from "../lib/live";
import { go } from "../lib/router";
import { canKeepOnTop, keepCardOnTop } from "../components/LiveCard";
import { ShortcutsPanel } from "../components/ShortcutsPanel";
import { SpeakerTag } from "../components/SpeakerTag";
import { hasVoices, keyOf, speakerName } from "../lib/speakers";
import { PageHead } from "../components/bits";
import { capabilityWarnings, getCapabilities, type Capabilities } from "../lib/capabilities";

export function Room() {
  const { t, session } = useApp();
  const { meeting } = useIgnis();
  const [consent, setConsent] = useState(false);
  const [shareTab, setShareTab] = useState(false);
  const [language, setLanguage] = useState<"en" | "pt">(session?.targetLang ?? "en"); // the profile's meeting language (#70)
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [mics, setMics] = useState<{ id: string; label: string }[]>([]);
  const [micId, setMicId] = useState(preferredMic);
  useEffect(() => {
    void listMics().then(setMics);
  }, []);
  // What the server can do, so the person knows before starting. A failure here never blocks the start.
  const [caps, setCaps] = useState<Capabilities | null>(null);
  useEffect(() => {
    let live = true;
    getCapabilities()
      .then((c) => live && setCaps(c))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const warnings = capabilityWarnings(caps);

  async function start() {
    setBusy(true);
    setFailed(null);
    // Both prompts need this click, so start them synchronously, before any await.
    const tabAudio = shareTab ? grabTabAudio() : undefined;
    void keepCardOnTop();
    try {
      await startLiveMeeting({
        language,
        capabilities: caps,
        tabAudio,
        onEnded: (id) => (watchMeeting(id), go(`reports/${id}`)),
        onGone: () => go("reports"),
      });
    } catch (err) {
      setFailed(err instanceof CaptureError ? err.code : isUnreachable(err) ? "unreachable" : "start_failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead title={t.navJoinRoom} intro={t.roomIntro} />
      <section className="panel" aria-labelledby="room-h">
        <h2 id="room-h" className="panel-title">
          {meeting ? t.roomLive : t.roomReady}
        </h2>
        <p className="muted small">{canKeepOnTop() ? t.roomOnTop : t.keepOnTopUnsupported}</p>

        {!meeting && (
          <>
            {warnings.length > 0 && (
              <ul className="notice caps-notice" role="status">
                {warnings.map((w) => (
                  <li key={w}>{t[w]}</li>
                ))}
              </ul>
            )}
            <label className="check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> {t.roomConsent}
            </label>
            <label className="check">
              <input type="checkbox" checked={shareTab} onChange={(e) => setShareTab(e.target.checked)} /> {t.roomShareTab}
            </label>
            <label className="field-label" htmlFor="meeting-lang">
              {t.roomMeetingLang}
            </label>
            <select id="meeting-lang" className="input" value={language} onChange={(e) => setLanguage(e.target.value as "en" | "pt")}>
              <option value="en">{t.roomLangEn}</option>
              <option value="pt">{t.roomLangPt}</option>
            </select>
            <label className="field-label" htmlFor="mic">
              {t.roomMic}
            </label>
            <select
              id="mic"
              className="input"
              value={micId}
              onChange={(e) => {
                setMicId(e.target.value);
                setPreferredMic(e.target.value);
              }}
            >
              <option value="">{t.roomMicDefault}</option>
              {mics.map((m, i) => (
                <option key={m.id} value={m.id}>
                  {m.label || `${t.roomMic} ${i + 1}`}
                </option>
              ))}
            </select>
            <button type="button" className="btn primary small-btn room-start" disabled={!consent || busy} onClick={start}>
              {t.startMeeting}
            </button>
            {failed && (
              <p className="error-box" role="alert">
                {startErrorText(t, failed)}
              </p>
            )}
          </>
        )}
        {meeting && (
          <button type="button" className="btn small-btn" onClick={endMeeting} disabled={meeting.phase === "ending"}>
            {meeting.phase === "ending" ? t.liveEnding : t.endMeeting}
          </button>
        )}
      </section>

      {meeting && <LiveTranscript m={meeting} />}
      <ShortcutsPanel />
    </>
  );
}

type Tr = ReturnType<typeof useApp>["t"];

const startErrorText = (t: Tr, code: string) =>
  code === "mic_denied"
    ? t.captureMicDenied
    : code === "mic_missing"
      ? t.captureMicMissing
      : code === "mic_busy"
        ? t.captureMicBusy
        : code === "audio_failed"
          ? t.audioFailed
          : code === "unreachable"
            ? t.serverUnreachable
            : t.roomStartFailed;

/** What the person can do about a problem, when there is something. */
function ErrorAction({ code }: { code: string }) {
  const { t } = useApp();
  if (code === "mic_lost" || code === "mic_silent")
    return (
      <button type="button" className="btn small-btn" onClick={() => void reopenMic()}>
        {t.captureMicReopen}
      </button>
    );
  if (code === "tab_ended" || code === "tab_audio_missing")
    return (
      <button type="button" className="btn small-btn" onClick={() => void shareTabAgain()}>
        {t.tabShareAgain}
      </button>
    );
  if (code === "connection_lost")
    return (
      <button type="button" className="btn small-btn" onClick={endMeeting}>
        {t.liveEndAndReport}
      </button>
    );
  return null;
}

function LiveTranscript({ m }: { m: LiveMeeting }) {
  const { t } = useApp();
  const numbered = hasVoices(m.segments, m.diarization);
  const who = (key: string | null, unknown?: string) => (
    <span className="who small">
      <SpeakerTag speakerKey={key} name={speakerName(t, key, numbered, unknown)} />
    </span>
  );
  const partials = (["me", "others"] as const).flatMap((s) => (m.partial[s] ? [{ speaker: s, text: m.partial[s]! }] : []));
  // Keep the newest words in view. Scrolling up to reread pauses this; going back to the end resumes it.
  const listRef = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [m.segments, m.partial]);
  // The box can start below the fold on short screens: bring it into view once, when the first words arrive.
  const empty = m.segments.length === 0 && partials.length === 0;
  useEffect(() => {
    if (!empty) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [empty]);
  return (
    <section className="panel" aria-labelledby="live-tr-h">
      <h2 id="live-tr-h" className="panel-title">
        {t.liveTranscript}
      </h2>
      {m.phase === "reconnecting" && (
        <p className="notice" role="status">
          {t.liveReconnecting}
        </p>
      )}
      {m.error && (
        <div className="error-box" role="alert">
          {liveErrorText(t, m.error)} <ErrorAction code={m.error} />
        </div>
      )}
      {empty ? (
        <p className="muted small">{t.liveNothingYet}</p>
      ) : (
        <ol
          ref={listRef}
          className="transcript live"
          aria-live="polite"
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {m.segments.map((s) => (
            <li key={s.id} className={s.speaker}>
              {who(keyOf(s))}
              <p>{s.text}</p>
            </li>
          ))}
          {partials.map((p) => (
            <li key={`partial-${p.speaker}`} className={p.speaker}>
              {who(keyOf({ speaker: p.speaker, speakerKey: p.speaker === "others" ? m.partialKey : "me" }), "…")}
              <p className="muted">{p.text}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
