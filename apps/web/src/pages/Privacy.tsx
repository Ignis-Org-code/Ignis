import { useApp } from "../lib/app-context";
import { legal, PILOT, type Para } from "../lib/legal";
import { href } from "../lib/router";
import { PageHead, Wordmark } from "../components/bits";
import { Prefs } from "../components/Prefs";

/** Privacy notice and pilot terms. Inside the shell when signed in, standalone when not. */
export function Privacy() {
  const { lang } = useApp();
  const doc = legal(lang);
  const date = new Intl.DateTimeFormat(lang === "pt" ? "pt-BR" : "en-GB", { day: "numeric", month: "long", year: "numeric" }).format(
    new Date(`${PILOT.updated}T12:00:00`),
  );

  const text = (p: Para, key: number) => (
    <p key={key}>
      {p.map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <mark key={i} className="gap">
            {doc.gapLabel}
          </mark>
        ),
      )}
    </p>
  );

  return (
    <article className="legal">
      <PageHead title={doc.title} intro={doc.intro}>
        <p className="small muted">
          {doc.draft} · {doc.updated} {date}
        </p>
      </PageHead>
      {doc.sections.map((s) => (
        <section key={s.id} className="panel" aria-labelledby={`legal-${s.id}`}>
          <h2 id={`legal-${s.id}`} className="panel-title">
            {s.title}
          </h2>
          {s.body.map((b, i) =>
            Array.isArray(b) ? (
              text(b, i)
            ) : (
              <ul key={i}>
                {b.list.map((item, j) => (
                  <li key={j}>{text(item, j)}</li>
                ))}
              </ul>
            ),
          )}
        </section>
      ))}
    </article>
  );
}

/** The same page for people who aren't signed in, linked from under the sign-in card. */
export function PublicPrivacy() {
  const { t } = useApp();
  return (
    <div className="legal-public">
      <header className="row-between">
        <Wordmark full />
        <Prefs />
      </header>
      <main id="main" className="main">
        <Privacy />
        <p className="small center legal-back">
          <a className="link-btn" href={href("sign-in")}>
            {t.backToSignIn}
          </a>
        </p>
      </main>
    </div>
  );
}
