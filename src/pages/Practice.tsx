import { useApp } from "../lib/app-context";
import { href } from "../lib/router";
import { words } from "../lib/sample-data";
import { PageHead } from "../components/bits";

export function Practice() {
  const { t } = useApp();
  const ready = words.filter((w) => w.stage >= 1 && w.stage <= 3).length;

  return (
    <>
      <PageHead title={t.navPractice} intro={t.practiceIntro} />

      <section className="panel" aria-labelledby="how-h">
        <h2 id="how-h" className="panel-title">
          {t.howItWorks}
        </h2>
        <ol className="steps">
          <li>{t.practiceStep1}</li>
          <li>{t.practiceStep2}</li>
          <li>{t.practiceStep3}</li>
        </ol>
      </section>

      <section className="panel desktop-callout" aria-labelledby="desk-h">
        <h2 id="desk-h">{t.practiceDesktopTitle}</h2>
        <p className="muted">{t.practiceDesktopBody}</p>
        <p className="small">{t.wordsReady(ready)}</p>
      </section>

      <a className="btn small-btn" href={href("words")}>
        {t.seeMyWords}
      </a>
    </>
  );
}

export function Placeholder({ title }: { title: string }) {
  const { t } = useApp();
  return (
    <>
      <PageHead title={title} />
      <p className="empty">{t.comingSoonBody}</p>
      <a className="btn small-btn" href={href("overview")}>
        {t.backToOverview}
      </a>
    </>
  );
}
