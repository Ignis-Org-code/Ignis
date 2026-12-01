import { useApp, useLocaleDate } from "../lib/app-context";
import { minutesSpokenThisWeek, recurring, weekly } from "../lib/meeting-data";
import { BarChart } from "../components/BarChart";
import { href } from "../lib/router";
import { week, wordById } from "../lib/sample-data";
import { Icon, StageMeter, stageName } from "../components/bits";

export function Overview() {
  const { t, session, lang } = useApp();
  const fmt = useLocaleDate();
  const weeks = (k: "hesitations" | "fillers") => weekly.map((w) => ({ key: w.week, label: w.week.slice(-3), value: w[k] }));

  return (
    <>
      <header className="page-head">
        <h1>{t.hello(session?.firstName ?? "Ana")}</h1>
        <p className="muted small">{t.onlyYou}</p>
      </header>

      <div className="overview-grid">
        <section className="panel week" aria-labelledby="week-h">
          <div className="row-between">
            <h2 id="week-h" className="panel-title">
              {t.thisWeek}
            </h2>
            <span className="muted small">{week.label}</span>
          </div>
          <div className="count-row">
            <p className="big-count">
              <span>{week.meetings}</span> {t.meetingsWithIgnis}
            </p>
            <p className="big-count">
              <span>{minutesSpokenThisWeek}</span> {t.minutesSpeaking}
            </p>
          </div>

          <h3 className="sub-title">{t.howWordsMoved}</h3>
          <ul className="moves">
            {week.moves.map((m) => {
              const w = wordById(m.wordId);
              if (!w) return null;
              return (
                <li key={m.wordId}>
                  <span className="move-word">{w.word}</span>
                  <span className="move-path muted">
                    {stageName(t, m.from)} <span aria-hidden="true">›</span> <span className="fg">{stageName(t, m.to)}</span>
                  </span>
                  <StageMeter stage={m.to} />
                </li>
              );
            })}
          </ul>
          <p className="encourage">{t.wordsMovedNote(week.moves.length)}</p>
        </section>

        <section className="panel" aria-labelledby="needed-h">
          <h2 id="needed-h" className="panel-title">
            {t.wordsNeeded}
          </h2>
          <ul className="needed">
            {week.needed.map((n) => {
              const w = wordById(n.wordId);
              if (!w) return null;
              return (
                <li key={n.wordId}>
                  <span className="needed-word">{w.word}</span>
                  <span className="muted small">
                    {w.native} · {t.timesNeeded(n.times)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section className="panel trends" aria-label={`${t.stuckPerWeek}, ${t.fillersPerWeek}`}>
        <BarChart title={t.stuckPerWeek} note={t.fewerIsBetter} data={weeks("hesitations")} colLabel={t.countCol} />
        <BarChart title={t.fillersPerWeek} note={t.fewerIsBetter} data={weeks("fillers")} colLabel={t.countCol} />
      </section>

      <section className="panel" aria-labelledby="rec-h">
        <h2 id="rec-h" className="panel-title">
          {t.recurringTitle}
        </h2>
        <p className="muted small">{t.recurringIntro}</p>
        <table className="recurring">
          <thead>
            <tr>
              <th scope="col" className="sr-only">
                #
              </th>
              <th scope="col" className="sr-only">
                {t.recurringTitle}
              </th>
              <th scope="col" className="num">
                {t.timesCol}
              </th>
              <th scope="col">{t.lastSeen}</th>
            </tr>
          </thead>
          <tbody>
            {recurring.slice(0, 10).map((e, i) => (
              <tr key={e.pattern}>
                <td className="rank muted">{i + 1}</td>
                <td>
                  <span className="rec-pattern">{e.pattern}</span>
                  <span className="muted small">{e.label[lang]}</span>
                </td>
                <td className="num">{e.count}×</td>
                <td className="muted small">{fmt(e.lastSeen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <h2 className="section-label">{t.goTo}</h2>
      <div className="goto">
        {[
          { path: "words", title: t.navWords, hint: t.goWordsHint },
          { path: "reports", title: t.navReports, hint: t.goReportsHint },
          { path: "practice", title: t.navPractice, hint: t.goPracticeHint },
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
