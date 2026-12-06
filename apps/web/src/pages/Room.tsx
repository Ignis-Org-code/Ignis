// Join a room: starts Ignis for a meeting. The live card opens on top of the call and the words
// show up here as they are said.
import { useState } from "react";
import { useApp } from "../lib/app-context";
import { useIgnis, type LiveMeeting } from "../lib/ignis";
import { endMeeting, grabTabAudio, startLiveMeeting } from "../lib/live";
import { go } from "../lib/router";
import { canKeepOnTop, keepCardOnTop } from "../components/LiveCard";
import { PageHead } from "../components/bits";

export function Room() {
  const { t } = useApp();
  const { meeting } = useIgnis();
  const [consent, setConsent] = useState(false);
  const [shareTab, setShareTab] = useState(false);
  const [language, setLanguage] = useState<"en" | "pt">("en");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setBusy(true);
    setFailed(false);
    // Both prompts need this click, so start them synchronously, before any await.
    const tabAudio = shareTab ? grabTabAudio() : undefined;
    void keepCardOnTop();
    try {
      await startLiveMeeting({ language, tabAudio, onEnded: (id) => go(`reports/${id}`) });
    } catch {
      setFailed(true);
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
            <button type="button" className="btn primary small-btn room-start" disabled={!consent || busy} onClick={start}>
              {t.startMeeting}
            </button>
            {failed && (
              <p className="error-box" role="alert">
                {t.roomStartFailed}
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
    </>
  );
}

const errorText = (t: ReturnType<typeof useApp>["t"], code: string) =>
  code === "tab_audio_missing"
    ? t.liveTabAudioMissing
    : code === "connection_lost"
      ? t.liveConnectionLost
      : code === "hints_unavailable"
        ? t.liveHintsUnavailable
        : code.startsWith("stt_")
          ? t.liveSttFailed
          : t.liveGenericError;

function LiveTranscript({ m }: { m: LiveMeeting }) {
  const { t } = useApp();
  const who = (s: "me" | "others") => (s === "me" ? t.liveMe : t.liveOthers);
  const partials = (["me", "others"] as const).flatMap((s) => (m.partial[s] ? [{ speaker: s, text: m.partial[s]! }] : []));
  return (
    <section className="panel" aria-labelledby="live-tr-h">
      <h2 id="live-tr-h" className="panel-title">
        {t.liveTranscript}
      </h2>
      {m.error && (
        <p className="error-box" role="alert">
          {errorText(t, m.error)}
        </p>
      )}
      {m.segments.length === 0 && partials.length === 0 ? (
        <p className="muted small">{t.liveNothingYet}</p>
      ) : (
        <ol className="transcript" aria-live="polite">
          {m.segments.map((s) => (
            <li key={s.id} className={s.speaker}>
              <span className="who small">{who(s.speaker)}</span>
              <p>{s.text}</p>
            </li>
          ))}
          {partials.map((p) => (
            <li key={`partial-${p.speaker}`} className={p.speaker}>
              <span className="who small">{who(p.speaker)}</span>
              <p className="muted">{p.text}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
