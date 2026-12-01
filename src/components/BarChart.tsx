import { useId, useState } from "react";
import { useApp } from "../lib/app-context";

type Datum = { key: string; label: string; value: number };

/**
 * One-series column chart: thin bars with 4px rounded tops on a shared baseline, 2px+ gaps,
 * a recessive grid, the latest value labelled directly, a hover/focus tooltip per bar,
 * and a table view. One series, so no legend: the title names it.
 */
export function BarChart({ title, note, data, colLabel }: { title: string; note?: string; data: Datum[]; colLabel: string }) {
  const { t } = useApp();
  const uid = useId();
  const [hover, setHover] = useState<number | null>(null);

  const W = 320;
  const H = 150;
  const pad = { top: 22, right: 8, bottom: 22, left: 28 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.value), 1));
  const slot = plotW / data.length;
  const barW = Math.min(28, slot * 0.6);
  const y = (v: number) => pad.top + plotH - (v / max) * plotH;
  const base = pad.top + plotH;
  const last = data.length - 1;

  return (
    <figure className="chart" aria-labelledby={`${uid}-t`}>
      <figcaption>
        <h3 id={`${uid}-t`} className="panel-title">
          {title}
        </h3>
        {note && <p className="small muted">{note}</p>}
      </figcaption>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}>
          {[0, max / 2, max].map((g) => (
            <g key={g} className="chart-grid">
              <line x1={pad.left} x2={W - pad.right} y1={y(g)} y2={y(g)} />
              <text x={pad.left - 6} y={y(g)} dy="0.32em" textAnchor="end">
                {g}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = pad.left + slot * i + slot / 2;
            const top = y(d.value);
            const h = base - top;
            const r = Math.min(4, h, barW / 2);
            const x0 = cx - barW / 2;
            const x1 = cx + barW / 2;
            const path =
              h <= 0
                ? ""
                : `M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x1 - r} Q${x1},${top} ${x1},${top + r} V${base} Z`;
            return (
              <g
                key={d.key}
                className={`chart-bar ${hover === i ? "hot" : ""} ${hover !== null && hover !== i ? "dim" : ""}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                {/* Hit target taller and wider than the bar. */}
                <rect className="chart-hit" x={pad.left + slot * i} y={pad.top} width={slot} height={plotH} />
                <path d={path} />
                <text className="chart-x" x={cx} y={H - 6} textAnchor="middle">
                  {d.label}
                </text>
                {i === last && hover === null && (
                  <text className="chart-value" x={cx} y={top - 6} textAnchor="middle">
                    {d.value}
                  </text>
                )}
              </g>
            );
          })}
          <line className="chart-base" x1={pad.left} x2={W - pad.right} y1={base} y2={base} />
        </svg>
        {hover !== null && (
          <div
            className="chart-tip"
            role="presentation"
            style={{
              left: `${((pad.left + slot * hover + slot / 2) / W) * 100}%`,
              top: `${(y(data[hover].value) / H) * 100}%`,
            }}
          >
            <span className="muted">{data[hover].key}</span>
            <b>{data[hover].value}</b>
          </div>
        )}
      </div>
      <details className="chart-table">
        <summary className="small">{t.showTable}</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">{t.weekCol}</th>
              <th scope="col">{colLabel}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <td>{d.key}</td>
                <td>{d.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Round the axis top up to 1, 2, 5 × 10ⁿ, then make it even so the midline is a whole number. */
function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  const m = [1, 2, 5, 10].find((s) => s * p >= v)! * p;
  return m % 2 === 0 ? m : m + 1;
}
