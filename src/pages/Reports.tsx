import { useEffect, useRef, useState } from "react";
import { useApp, useLocaleDate } from "../lib/app-context";
import { deleteMeeting } from "../lib/api";
import { go, href } from "../lib/router";
import { reports, wordById } from "../lib/sample-data";
import { Icon, PageHead } from "../components/bits";
import { MeetingSections, TrainToggle } from "./Meeting";

// Set just before navigating back to the list, so the list can confirm the deletion once.
let justDeleted = false;

export function Reports() {
  const { t, deletedMeetings } = useApp();
  const fmt = useLocaleDate();
  const visible = reports.filter((r) => !deletedMeetings.includes(r.id));
  const [deletedNote] = useState(() => justDeleted);
  useEffect(() => {
    justDeleted = false;
  }, []);

  return (
    <>
      <PageHead title={t.navReports} intro={t.reportsIntro} />
      {deletedNote && (
        <p className="notice deleted-note" role="status">
          {t.meetingDeleted}
        </p>
      )}
      {visible.length === 0 ? (
        <p className="empty">{t.noReportsYet}</p>
      ) : (
        <ul className="report-list">
          {visible.map((r) => (
            <li key={r.id}>
              <a className="report-row" href={href(`reports/${r.id}`)}>
                <span>
                  <b>{fmt(r.at)}</b>
                  <span className="muted small">
                    {t.toPutRight(r.corrections.length)} · {t.wordsNeededCount(r.wordsNeeded.length)}
                  </span>
                </span>
                {Icon.chevron}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ReportDetail({ id }: { id: string }) {
  const { t, lang, deletedMeetings } = useApp();
  const fmt = useLocaleDate();
  const r = deletedMeetings.includes(id) ? undefined : reports.find((x) => x.id === id);

  const back = (
    <a className="back-link" href={href("reports")}>
      {Icon.back}
      {t.backToReports}
    </a>
  );

  if (!r) {
    return (
      <>
        {back}
        <p className="empty">{t.reportNotFound}</p>
      </>
    );
  }

  return (
    <>
      {back}
      <PageHead title={t.reportFrom(fmt(r.at))}>
        <p className="muted small">{t.onlyYou}</p>
      </PageHead>

      <div className="report-top">
        <section className="panel focus" aria-labelledby="next-h">
          <h2 id="next-h" className="panel-title">
            {t.nextTime}
          </h2>
          <p className="focus-text">{r.nextTime}</p>
        </section>
        <section className="panel" aria-labelledby="well-h">
          <h2 id="well-h" className="panel-title">
            {t.wentWell}
          </h2>
          <ul className="plain">
            {r.wentWell.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      </div>

      {r.corrections.length > 0 && (
        <section className="panel" aria-labelledby="fix-h">
          <h2 id="fix-h" className="panel-title">
            {t.putRight}
          </h2>
          <p className="muted small">{t.trainNote}</p>
          <ol className="corrections">
            {r.corrections.map((c) => (
              <li key={c.said}>
                <p className="muted small">
                  {c.label[lang]} · {c.count}×
                </p>
                <p className="said">
                  <span className="sr-only">{t.youSaid}: </span>
                  <del>{c.said}</del>
                </p>
                <p className="better">
                  <span className="sr-only">{t.better}: </span>
                  {c.better}
                </p>
                <p className="explain">{c.explanation}</p>
                <TrainToggle improvementId={`${r.id}:${c.said}`} />
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="panel needed-strip" aria-labelledby="rw-h">
        <h2 id="rw-h" className="panel-title">
          {t.wordsNeeded}
        </h2>
        <ul>
          {r.wordsNeeded.map((id) => {
            const w = wordById(id);
            return w ? (
              <li key={id}>
                <b>{w.word}</b> <span className="muted">{w.native}</span>
              </li>
            ) : null;
          })}
        </ul>
      </section>

      <MeetingSections id={r.id} />

      <DeleteMeeting id={r.id} />
    </>
  );
}

/** LGPD erasure for one meeting: explain what goes, ask once more, then delete. */
function DeleteMeeting({ id }: { id: string }) {
  const { t, markMeetingDeleted } = useApp();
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
      markMeetingDeleted(id);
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
