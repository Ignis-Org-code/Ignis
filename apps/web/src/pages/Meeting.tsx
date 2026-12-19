// Meeting detail (E5-4) and speech metrics (E5-5), shown under a meeting's report.
import { useEffect, useState } from "react";
import { useApp } from "../lib/app-context";
import { endMeetingById, getMeeting, markForTraining, reprocessMeeting } from "../lib/api";
import { SpeakerTag } from "../components/SpeakerTag";
import { hasVoices, keyOf, speakerName } from "../lib/speakers";
import { watchMeeting } from "../lib/watch";
import type { MeetingDetail, SpeechMetrics, Summary } from "../lib/meeting-data";

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const POLL_LIMIT_MS = 5 * 60_000;

type Load = { state: "loading" } | { state: "error" } | { state: "missing" } | { state: "ok"; m: MeetingDetail };

/** Loads one meeting and keeps it fresh while the summary is still being made. */
export function useMeeting(id: string) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [tick, setTick] = useState(0);
  // Polling stops after a while instead of running forever on a meeting that is stuck.
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    let live = true;
    getMeeting(id)
      .then((m) => live && setLoad(m ? { state: "ok", m } : { state: "missing" }))
      .catch(() => live && setLoad((cur) => (cur.state === "ok" ? cur : { state: "error" })));
    return () => {
      live = false;
    };
  }, [id, tick]);

  // The summary runs in the background after the meeting ends: look again until it is done.
  const processing = load.state === "ok" && (load.m.status === "processing" || load.m.status === "live");
  useEffect(() => {
    if (!processing || gaveUp) return;
    const timer = setInterval(() => setTick((n) => n + 1), 3000);
    const stop = setTimeout(() => setGaveUp(true), POLL_LIMIT_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [processing, gaveUp]);

  return {
    load,
    gaveUp,
    keepWaiting: () => {
      setGaveUp(false);
      setTick((n) => n + 1);
    },
    reload: () => setTick((n) => n + 1),
    set: (m: MeetingDetail) => setLoad({ state: "ok", m }),
    retry: () => {
      setLoad({ state: "loading" });
      setTick((n) => n + 1);
    },
  };
}

export function MeetingSections({
  m,
  onChange,
  gaveUp,
  keepWaiting,
}: {
  m: MeetingDetail;
  onChange: (next: MeetingDetail) => void;
  gaveUp?: boolean;
  keepWaiting?: () => void;
}) {
  return (
    <>
      {m.status === "live" && <LivePanel id={m.id} onChange={onChange} />}
      {m.status === "processing" && <StatusPanel kind="processing" slow={gaveUp} onWait={keepWaiting} />}
      {m.status === "failed" && (
        <StatusPanel
          kind="failed"
          onRetry={async () => {
            const next = await reprocessMeeting(m.id);
            if (next) onChange(next);
          }}
        />
      )}
      {m.status === "ready" && m.metrics && <Metrics x={m.metrics} durationMin={m.durationMin} />}
      {m.status === "ready" && m.summary && <SummaryPanel s={m.summary} />}
      <Hints m={m} />
      <Translations m={m} />
      <Transcript m={m} />
    </>
  );
}

/** A meeting still marked live: the person is in it, or closed the tab and the server has not ended it yet. */
function LivePanel({ id, onChange }: { id: string; onChange: (next: MeetingDetail) => void }) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <section className="panel status-panel" role="status">
      <h2 className="panel-title">{t.meetingStatusLive}</h2>
      <button
        type="button"
        className="btn small-btn"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await endMeetingById(id);
            watchMeeting(id);
            const next = await getMeeting(id);
            if (next) onChange(next);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t.meetingEnding : t.meetingEnd}
      </button>
    </section>
  );
}

function StatusPanel({
  kind,
  onRetry,
  slow,
  onWait,
}: {
  kind: "processing" | "failed";
  onRetry?: () => Promise<void>;
  slow?: boolean;
  onWait?: () => void;
}) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const failed = kind === "failed";
  return (
    <section className={`panel status-panel ${failed ? "failed" : ""}`} role={failed ? "alert" : "status"}>
      <h2 className="panel-title">{failed ? t.failedTitle : t.processingTitle}</h2>
      <p className="muted small">{failed ? t.failedBody : t.processingBody}</p>
      {slow && !failed && (
        <p className="small">
          {t.stillPreparing}{" "}
          <button type="button" className="link-btn" onClick={onWait}>
            {t.retry}
          </button>
        </p>
      )}
      {failed && onRetry && (
        <button
          type="button"
          className="btn small-btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onRetry();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? t.reprocessing : t.reprocess}
        </button>
      )}
    </section>
  );
}

function Metrics({ x, durationMin }: { x: SpeechMetrics; durationMin: number }) {
  const { t } = useApp();
  const [lo, hi] = x.wpmRange;
  const paceNote = x.wpm < lo ? t.paceSlow : x.wpm > hi ? t.paceFast : t.paceOk;
  return (
    <section className="panel" aria-labelledby="speech-h">
      <h2 id="speech-h" className="panel-title">
        {t.speechTitle}
      </h2>
      <p className="muted small">{t.minutesSpokenIn(x.minutesSpoken, durationMin)}</p>
      <div className="stat-tiles">
        <div className="stat-tile">
          <p className="stat-label">{t.pace}</p>
          <p className="stat-value">
            {x.wpm} <span className="stat-unit">{t.wpmUnit}</span>
          </p>
          <p className="small muted">
            {t.paceRange(lo, hi)} {paceNote}
          </p>
        </div>
        <div className="stat-tile">
          <p className="stat-label">{t.fillersTitle}</p>
          <p className="stat-value">{x.fillers.count}</p>
          {x.fillers.examples.length > 0 && (
            <p className="small muted">{t.fillersExamples(x.fillers.examples.map((e) => `“${e}”`).join(", "))}</p>
          )}
        </div>
        <div className="stat-tile">
          <p className="stat-label">{t.stuckTitle}</p>
          <p className="stat-value">{x.hints.auto + x.hints.manual}</p>
          <p className="small muted">{t.hintsBreakdown(x.hints.auto, x.hints.manual)}</p>
        </div>
      </div>
    </section>
  );
}

function SummaryPanel({ s }: { s: Summary }) {
  const { t } = useApp();
  const list = (title: string, items: string[]) => (
    <>
      <h3 className="sub-title">{title}</h3>
      {items.length ? (
        <ul className="plain">
          {items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{t.noneRecorded}</p>
      )}
    </>
  );
  return (
    <section className="panel" aria-labelledby="sum-h">
      <h2 id="sum-h" className="panel-title">
        {t.summaryTitle}
      </h2>
      <p className="summary-text">{s.executive}</p>
      <div className="summary-cols">
        <div>{list(t.topics, s.topics)}</div>
        <div>{list(t.decisions, s.decisions)}</div>
        <div>{list(t.nextSteps, s.nextSteps)}</div>
      </div>
    </section>
  );
}

function Hints({ m }: { m: MeetingDetail }) {
  const { t } = useApp();
  return (
    <section className="panel" aria-labelledby="hints-h">
      <h2 id="hints-h" className="panel-title">
        {t.hintsTitle}
      </h2>
      {m.hints.length === 0 ? (
        <p className="small muted">{t.noHints}</p>
      ) : (
        <ul className="hint-list">
          {m.hints.map((h) => (
            <li key={h.atMs}>
              <span className="time muted small">{clock(h.atMs)}</span>
              <span>
                <b>{h.suggestion}</b> <span className="muted">{h.gloss}</span>
              </span>
              <span className="small muted">
                {h.trigger === "auto" ? t.hintAuto : t.hintManual} · {h.accepted ? t.hintUsed : t.hintNotUsed}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Translations({ m }: { m: MeetingDetail }) {
  const { t } = useApp();
  const numbered = hasVoices(m.transcript);
  const lines = new Map(m.transcript.map((s) => [s.id, s]));
  const keyFor = (x: MeetingDetail["translations"][number]) =>
    keyOf(lines.get(x.segmentId ?? "") ?? { speaker: x.direction === "meToMeeting" ? "me" : "others" });
  return (
    <section className="panel" aria-labelledby="tr-h">
      <h2 id="tr-h" className="panel-title">
        {t.translationsTitle}
      </h2>
      {m.translations.length === 0 ? (
        <p className="small muted">{t.noTranslations}</p>
      ) : (
        <ul className="translation-list">
          {m.translations.map((x) => (
            <li key={x.id}>
              <p className="small muted">
                <SpeakerTag speakerKey={keyFor(x)} name={speakerName(t, keyFor(x), numbered)} /> · {clock(x.atMs)} ·{" "}
                {x.direction === "othersToNative" ? t.dirOthersToNative : t.dirMeToMeeting}
              </p>
              <p className="said-plain">{x.sourceText}</p>
              <p className="translated">{x.translatedText}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Transcript({ m }: { m: MeetingDetail }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const numbered = hasVoices(m.transcript);
  const translated = new Map(m.translations.map((x) => [x.segmentId, x.translatedText]));
  return (
    <section className="panel" aria-labelledby="tx-h">
      <div className="row-between">
        <h2 id="tx-h" className="panel-title">
          {t.transcriptTitle}
        </h2>
        <button type="button" className="link-btn small" aria-expanded={open} aria-controls="tx-body" onClick={() => setOpen((o) => !o)}>
          {open ? t.hideTranscript : t.showTranscript(m.transcript.length)}
        </button>
      </div>
      {open && (
        <ol id="tx-body" className="transcript">
          {m.transcript.map((s) => (
            <li key={s.id} className={s.speaker}>
              <span className="who small">
                <SpeakerTag speakerKey={keyOf(s)} name={speakerName(t, keyOf(s), numbered)} />{" "}
                <span className="muted">{clock(s.startMs)}</span>
              </span>
              <p>{s.text}</p>
              {translated.has(s.id) && <p className="translated small">{translated.get(s.id)}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * "Train this" on one correction (E5-4 → E6-4). Starts from `markedForTraining` as the API sent it.
 * If saving fails the toggle goes back and says so.
 */
export function TrainToggle({ improvementId, initial }: { improvementId: string; initial: boolean }) {
  const { t } = useApp();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    const next = !on;
    setOn(next); // show it right away
    setBusy(true);
    setFailed(false);
    try {
      await markForTraining(improvementId, next);
    } catch {
      setOn(!next);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={`btn train-btn ${on ? "on" : ""}`} aria-pressed={on} disabled={busy} onClick={toggle}>
        {on ? `✓ ${t.inTraining}` : t.trainThis}
      </button>
      {failed && (
        <p className="error small" role="alert">
          {t.trainFailed}
        </p>
      )}
    </>
  );
}
