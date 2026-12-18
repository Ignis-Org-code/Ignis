// Overview: the person's real meetings (GET /meetings). How words move, the words needed and recurring
// mistakes come back here with My words and Practice (src/lib/features.ts).
import { useEffect, useState } from "react";
import { useApp } from "../lib/app-context";
import { listMeetings, type MeetingListItem } from "../lib/api";
import { href } from "../lib/router";
import { isoWeek } from "../lib/insights";
import { weekStats } from "../lib/overview";
import { Icon } from "../components/bits";
import { MeetingRow } from "./Reports";

const RECENT = 5;

export function Overview() {
  const { t, session } = useApp();
  const name = session?.firstName?.trim();
  const [state, setState] = useState<{ s: "loading" } | { s: "error" } | { s: "ok"; items: MeetingListItem[] }>({ s: "loading" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    listMeetings(100)
      .then((items) => live && setState({ s: "ok", items }))
      // Keep what is on screen if a refresh fails; only the first load shows the error.
      .catch(() => live && setState((cur) => (cur.s === "ok" ? cur : { s: "error" })));
    return () => {
      live = false;
    };
  }, [tick]);

  // A meeting still being summarized (or left open) refreshes on its own, like on Reports.
  const pending = state.s === "ok" && state.items.some((m) => m.status === "processing" || m.status === "live");
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(timer);
  }, [pending]);

  const head = (
    <header className="page-head">
      <h1>{name ? t.hello(name) : t.helloNoName}</h1>
      <p className="muted small">{t.onlyYou}</p>
    </header>
  );

  if (state.s === "loading")
    return (
      <>
        {head}
        <p className="notice loading-note" role="status">
          {t.loadingMeeting}
        </p>
      </>
    );

  if (state.s === "error")
    return (
      <>
        {head}
        <div className="error-box" role="alert">
          {t.reportsLoadFailed}{" "}
          <button type="button" className="link-btn" onClick={() => (setState({ s: "loading" }), setTick((n) => n + 1))}>
            {t.retry}
          </button>
        </div>
        <GoTo />
      </>
    );

  // No meetings yet: one clear empty state instead of empty panels.
  if (state.items.length === 0)
    return (
      <>
        {head}
        <section className="panel overview-empty" aria-labelledby="empty-h">
          <h2 id="empty-h" className="panel-title">
            {t.overviewEmptyTitle}
          </h2>
          <p className="muted">{t.overviewEmptyBody}</p>
        </section>
        <GoTo />
      </>
    );

  const week = weekStats(state.items);
  return (
    <>
      {head}

      <section className="panel week" aria-labelledby="week-h">
        <div className="row-between">
          <h2 id="week-h" className="panel-title">
            {t.thisWeek}
          </h2>
          <span className="muted small">{isoWeek()}</span>
        </div>
        <div className="count-row">
          <p className="big-count">
            <span>{week.meetings}</span> {t.meetingsWithIgnis}
          </p>
          <p className="big-count">
            <span>{week.minutes}</span> {t.minutesInMeetings}
          </p>
        </div>
      </section>

      <section className="panel" aria-labelledby="recent-h">
        <h2 id="recent-h" className="panel-title">
          {t.recentMeetings}
        </h2>
        <ul className="report-list">
          {state.items.slice(0, RECENT).map((m) => (
            <MeetingRow key={m.id} m={m} />
          ))}
        </ul>
        <p className="see-all">
          <a className="link-btn" href={href("reports")}>
            {t.seeAllMeetings}
          </a>
        </p>
      </section>

      <GoTo />
    </>
  );
}

function GoTo() {
  const { t } = useApp();
  return (
    <>
      <h2 className="section-label">{t.goTo}</h2>
      <div className="goto">
        {[
          { path: "join", title: t.navJoinRoom, hint: t.goJoinHint },
          { path: "reports", title: t.navReports, hint: t.goReportsHint },
        ].map((g) => (
          <a key={g.path} className="goto-link" href={href(g.path)}>
            <span>
              <b>{g.title}</b>
              <span className="muted small">{g.hint}</span>
            </span>
            {Icon.chevron}
          </a>
        ))}
      </div>
    </>
  );
}
