import { useApp, useLocaleDate } from "../lib/app-context";
import { href } from "../lib/router";
import { reports, wordById } from "../lib/sample-data";
import { Icon, PageHead } from "../components/bits";

export function Reports() {
  const { t } = useApp();
  const fmt = useLocaleDate();

  return (
    <>
      <PageHead title={t.navReports} intro={t.reportsIntro} />
      {reports.length === 0 ? (
        <p className="empty">{t.noReportsYet}</p>
      ) : (
        <ul className="report-list">
          {reports.map((r) => (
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
  const { t, lang } = useApp();
  const fmt = useLocaleDate();
  const r = reports.find((x) => x.id === id);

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
    </>
  );
}
