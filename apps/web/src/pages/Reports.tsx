import { useEffect, useRef, useState } from "react";
import { useApp, useLocaleDate } from "../lib/app-context";
import { deleteMeeting, listMeetings, type MeetingListItem } from "../lib/api";
import { go, href } from "../lib/router";
import { Icon, PageHead } from "../components/bits";
import { MeetingSections, TrainToggle, useMeeting } from "./Meeting";
import { improvementLabel, isSpeechHabit } from "../lib/categories";
import { trainingOn } from "../lib/features";

// Set just before navigating back to the list, so the list can confirm the deletion once.
let justDeleted = false;

export function Reports() {
  const { t } = useApp();
  const [state, setState] = useState<{ s: "loading" } | { s: "error" } | { s: "ok"; items: MeetingListItem[] }>({ s: "loading" });
  const [deletedNote] = useState(() => justDeleted);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    justDeleted = false;
    let live = true;
    listMeetings()
      .then((items) => live && setState({ s: "ok", items }))
      // Keep what is on screen if a refresh fails; only the first load shows the error.
      .catch(() => live && setState((cur) => (cur.s === "ok" ? cur : { s: "error" })));
    return () => {
      live = false;
    };
  }, [tick]);

  // Meetings still being summarized (or left open) refresh on their own, and the checking stops when none is left.
  const pending = state.s === "ok" && state.items.some((m) => m.status === "processing" || m.status === "live");
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(timer);
  }, [pending]);

  return (
    <>
      <PageHead title={t.navReports} intro={t.reportsIntro} />
      {deletedNote && (
        <p className="notice deleted-note" role="status">
          {t.meetingDeleted}
        </p>
      )}
      {state.s === "loading" && (
        <p className="notice loading-note" role="status">
          {t.loadingMeeting}
        </p>
      )}
      {state.s === "error" && (
        <div className="error-box" role="alert">
          {t.reportsLoadFailed}{" "}
          <button type="button" className="link-btn" onClick={() => (setState({ s: "loading" }), setTick((n) => n + 1))}>
            {t.retry}
          </button>
        </div>
      )}
      {state.s === "ok" &&
        (state.items.length === 0 ? (
          <p className="empty">{t.noReportsYet}</p>
        ) : (
          <ul className="report-list">
            {state.items.map((r) => (
              <MeetingRow key={r.id} m={r} />
            ))}
          </ul>
        ))}
    </>
  );
}

/** One meeting in a list: when, status, length and hints. Opens its report. Also used on Overview. */
export function MeetingRow({ m }: { m: MeetingListItem }) {
  const { t } = useApp();
  const fmt = useLocaleDate();
  const status =
    m.status === "ready"
      ? t.meetingStatusReady
      : m.status === "failed"
        ? t.meetingStatusFailed
        : m.status === "live"
          ? t.meetingStatusLive
          : t.meetingStatusProcessing;
  return (
    <li>
      <a className="report-row" href={href(`reports/${m.id}`)}>
        <span>
          <b>{fmt(m.startedAt)}</b>
          <span className="muted small">
            {status}
            {m.durationS ? ` · ${t.meetingMinutes(Math.max(1, Math.round(m.durationS / 60)))}` : ""}
            {` · ${t.meetingHintsCount(m.hintCount)}`}
            {m.stutterCount !== undefined && ` · ${t.meetingStuckCount(m.stutterCount)}`}
          </span>
        </span>
        {Icon.chevron}
      </a>
    </li>
  );
}

export function ReportDetail({ id }: { id: string }) {
  const { t, lang } = useApp();
  const fmt = useLocaleDate();
  const { load, set, retry, gaveUp, keepWaiting } = useMeeting(id);

  const back = (
    <a className="back-link" href={href("reports")}>
      {Icon.back}
      {t.backToReports}
    </a>
  );

  if (load.state === "loading") {
    return (
      <>
        {back}
        <p className="notice loading-note" role="status" aria-live="polite">
          {t.loadingMeeting}
        </p>
      </>
    );
  }
  if (load.state === "error") {
    return (
      <>
        {back}
        <div className="error-box" role="alert">
          {t.meetingLoadFailed}{" "}
          <button type="button" className="link-btn" onClick={retry}>
            {t.retry}
          </button>
        </div>
      </>
    );
  }
  if (load.state === "missing") {
    return (
      <>
        {back}
        <p className="empty">{t.reportNotFound}</p>
      </>
    );
  }

  const m = load.m;
  const items = m.improvements ?? [];
  const wentWell = items.filter((i) => i.dimension === "strength");
  const fixes = items.filter((i) => i.dimension !== "strength");
  const nextTime = fixes[0]?.explanation;
  const words = m.hints.filter((h, i, all) => all.findIndex((x) => x.suggestion === h.suggestion) === i);

  return (
    <>
      {back}
      <PageHead title={t.reportFrom(fmt(m.startedAt ?? new Date().toISOString()))}>
        <p className="muted small">{t.onlyYou}</p>
      </PageHead>

      {m.status === "ready" && (nextTime || wentWell.length > 0) && (
        <div className="report-top">
          {nextTime && (
            <section className="panel focus" aria-labelledby="next-h">
              <h2 id="next-h" className="panel-title">
                {t.nextTime}
              </h2>
              <p className="focus-text">{nextTime}</p>
            </section>
          )}
          {wentWell.length > 0 && (
            <section className="panel" aria-labelledby="well-h">
              <h2 id="well-h" className="panel-title">
                {t.wentWell}
              </h2>
              <ul className="plain">
                {wentWell.map((w) => (
                  <li key={w.id}>{w.explanation}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {m.status === "ready" && fixes.length > 0 && (
        <section className="panel" aria-labelledby="fix-h">
          <h2 id="fix-h" className="panel-title">
            {t.putRight}
          </h2>
          {trainingOn && <p className="muted small">{t.trainNote}</p>}
          <ol className="corrections">
            {fixes.map((c) => {
              const label = improvementLabel(c, lang);
              // Fillers and hesitations are about how it was said: quote it, nothing to cross out.
              const habit = isSpeechHabit(c);
              return (
                <li key={c.id}>
                  {label && <p className="muted small">{label}</p>}
                  {habit ? (
                    <p className="said-plain">
                      <span className="sr-only">{t.youSaid}: </span>“{c.whatYouSaid}”
                    </p>
                  ) : (
                    <p className="said">
                      <span className="sr-only">{t.youSaid}: </span>
                      <del>{c.whatYouSaid}</del>
                    </p>
                  )}
                  {c.betterVersion && !habit && (
                    <p className="better">
                      <span className="sr-only">{t.better}: </span>
                      {c.betterVersion}
                    </p>
                  )}
                  <p className="explain">{c.explanation}</p>
                  {trainingOn && <TrainToggle improvementId={c.id} initial={c.markedForTraining} />}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {words.length > 0 && (
        <section className="panel needed-strip" aria-labelledby="rw-h">
          <h2 id="rw-h" className="panel-title">
            {t.wordsNeeded}
          </h2>
          <ul>
            {words.map((w) => (
              <li key={w.suggestion}>
                <b>{w.suggestion}</b> <span className="muted">{w.gloss}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <MeetingSections m={m} onChange={set} gaveUp={gaveUp} keepWaiting={keepWaiting} />

      <DeleteMeeting id={m.id} />
    </>
  );
}

/** LGPD erasure for one meeting: explain what goes, ask once more, then delete. */
function DeleteMeeting({ id }: { id: string }) {
  const { t } = useApp();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  // Focus the safe choice when asking; return focus to the trigger when the question closes.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (wasConfirming.current) openRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await deleteMeeting(id);
      justDeleted = true;
      go("reports");
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <section className="panel danger-zone" aria-labelledby="del-h">
      <h2 id="del-h" className="panel-title">
        {t.deleteMeetingTitle}
      </h2>
      <p className="muted small">{t.deleteMeetingBody}</p>
      {confirming ? (
        <div className="confirm" role="group" aria-labelledby="del-q">
          <p id="del-q">{t.deleteMeetingConfirm}</p>
          <div className="confirm-actions">
            <button type="button" className="btn danger" onClick={confirm} disabled={busy}>
              {busy ? t.deleting : t.deleteForGood}
            </button>
            <button ref={cancelRef} type="button" className="btn" onClick={() => setConfirming(false)} disabled={busy}>
              {t.cancel}
            </button>
          </div>
        </div>
      ) : (
        <button ref={openRef} type="button" className="btn small-btn danger-outline" onClick={() => setConfirming(true)}>
          {t.deleteMeeting}
        </button>
      )}
      {failed && (
        <p className="error-box" role="alert">
          {t.deleteFailed}
        </p>
      )}
    </section>
  );
}
