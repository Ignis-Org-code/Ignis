import { useApp } from "../lib/app-context";
import { href } from "../lib/router";
import { week, wordById } from "../lib/sample-data";
import { Icon, StageMeter, stageName } from "../components/bits";

export function Overview() {
  const { t, session } = useApp();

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
          <p className="big-count">
            <span>{week.meetings}</span> {t.meetingsWithIgnis}
          </p>

          <h3 className="sub-title">{t.howWordsMoved}</h3>
          <ul className="moves">
            {week.moves.map((m) => {
              const w = wordById(m.wordId);
              if (!w) return null;
              return (
                <li key={m.wordId}>
                  <span className="move-word">{w.word}</span>
                  <span className="move-path muted">
                    {stageName(t, m.from)} <span aria-hidden="true">›</span>{" "}
                    <span className="fg">{stageName(t, m.to)}</span>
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
