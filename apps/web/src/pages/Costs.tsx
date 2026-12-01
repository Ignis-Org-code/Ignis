// Cost per meeting (E7-3): STT + LLM, from the backend's call log. Company admins only.
import { Fragment, useEffect, useState } from "react";
import { useApp, useLocaleDate } from "../lib/app-context";
import { getCosts } from "../lib/api";
import { isStt, sumCost, type CallKind, type MeetingCost } from "../lib/cost-data";
import { PageHead } from "../components/bits";

type Data = Awaited<ReturnType<typeof getCosts>>;

export function Costs() {
  const { t, lang } = useApp();
  const fmtDate = useLocaleDate();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = () => {
    setFailed(false);
    setData(null);
    getCosts()
      .then(setData)
      .catch(() => setFailed(true));
  };
  useEffect(load, []);

  const locale = lang === "pt" ? "pt-BR" : "en-US";
  const usd = (v: number, digits = 2) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(v);
  const num = (v: number) => new Intl.NumberFormat(locale).format(v);
  const day = (iso: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00`));

  if (failed) {
    return (
      <>
        <PageHead title={t.navCosts} />
        <div className="error-box" role="alert">
          {t.costsLoadFailed}{" "}
          <button type="button" className="link-btn" onClick={load}>
            {t.retry}
          </button>
        </div>
      </>
    );
  }
  if (!data) {
    return (
      <>
        <PageHead title={t.navCosts} />
        <p className="notice" role="status">
          {t.loadingCosts}
        </p>
      </>
    );
  }

  const ms = data.meetings;
  const total = ms.reduce((s, m) => s + sumCost(m.calls), 0);
  const minutes = ms.reduce((s, m) => s + m.durationMin, 0);
  const perMin = minutes ? total / minutes : 0;
  const sttShare = total ? ms.reduce((s, m) => s + sumCost(m.calls, (c) => isStt(c.kind)), 0) / total : 0;

  return (
    <>
      <PageHead title={t.navCosts} intro={t.costsIntro}>
        <p className="small muted">{t.costsPeriod(day(data.from), day(data.to))}</p>
      </PageHead>

      <div className="stat-tiles cost-tiles">
        <div className="stat-tile">
          <p className="stat-label">{t.costTotal}</p>
          <p className="stat-value">{usd(total)}</p>
          <p className="small muted">{t.costTotalNote(ms.length, minutes)}</p>
        </div>
        <div className="stat-tile">
          <p className="stat-label">{t.costPerMeeting}</p>
          <p className="stat-value">{usd(ms.length ? total / ms.length : 0)}</p>
          <p className="small muted">{t.costSplit(Math.round(sttShare * 100))}</p>
        </div>
        <div className="stat-tile focus">
          <p className="stat-label">{t.cost30}</p>
          <p className="stat-value">{usd(perMin * 30)}</p>
          <p className="small muted">{t.cost30Note(usd(perMin, 3))}</p>
        </div>
      </div>

      <section className="panel" aria-labelledby="cm-h">
        <h2 id="cm-h" className="panel-title">
          {t.costByMeeting}
        </h2>
        {ms.length === 0 ? (
          <p className="small muted">{t.noCosts}</p>
        ) : (
          <table className="costs">
            <thead>
              <tr>
                <th scope="col">{t.costMeetingCol}</th>
                <th scope="col" className="num">
                  {t.costSttCol}
                </th>
                <th scope="col" className="num">
                  {t.costLlmCol}
                </th>
                <th scope="col" className="num">
                  {t.costTotalCol}
                </th>
              </tr>
            </thead>
            <tbody>
              {ms.map((m) => (
                <Fragment key={m.id}>
                  <tr>
                    <td>
                      <button
                        type="button"
                        className="link-btn cost-toggle"
                        aria-expanded={open === m.id}
                        aria-controls={`calls-${m.id}`}
                        onClick={() => setOpen(open === m.id ? null : m.id)}
                      >
                        {fmtDate(m.at)}
                      </button>
                      <span className="muted small"> · {t.minutesShort(m.durationMin)}</span>
                    </td>
                    <td className="num">
                      {usd(
                        sumCost(m.calls, (c) => isStt(c.kind)),
                        3,
                      )}
                    </td>
                    <td className="num">
                      {usd(
                        sumCost(m.calls, (c) => !isStt(c.kind)),
                        3,
                      )}
                    </td>
                    <td className="num strong">{usd(sumCost(m.calls), 3)}</td>
                  </tr>
                  {open === m.id && (
                    <tr id={`calls-${m.id}`} className="cost-calls">
                      <td colSpan={4}>
                        <Calls m={m} usd={usd} num={num} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t.costTotal}</th>
                <td className="num">
                  {usd(
                    ms.reduce((s, m) => s + sumCost(m.calls, (c) => isStt(c.kind)), 0),
                    3,
                  )}
                </td>
                <td className="num">
                  {usd(
                    ms.reduce((s, m) => s + sumCost(m.calls, (c) => !isStt(c.kind)), 0),
                    3,
                  )}
                </td>
                <td className="num strong">{usd(total, 3)}</td>
              </tr>
            </tfoot>
          </table>
        )}
        <p className="small muted cost-foot">{t.costsPrivacy}</p>
      </section>
    </>
  );
}

function Calls({ m, usd, num }: { m: MeetingCost; usd: (v: number, d?: number) => string; num: (v: number) => string }) {
  const { t } = useApp();
  const kindLabel: Record<CallKind, string> = {
    stt: t.callStt,
    hint: t.callHint,
    translate: t.callTranslate,
    summary: t.callSummary,
    improvements: t.callImprovements,
  };
  return (
    <ul className="call-list">
      {m.calls.map((c) => (
        <li key={c.kind}>
          <span>
            <b>{kindLabel[c.kind]}</b>
            <span className="muted small">
              {" "}
              · {c.model} · {c.count}× · {isStt(c.kind) ? t.audioMinutes(c.units) : t.tokens(num(c.units))}
            </span>
          </span>
          <span className="num">{usd(c.costUsd, 3)}</span>
        </li>
      ))}
    </ul>
  );
}
