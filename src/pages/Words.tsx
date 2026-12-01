import { useMemo, useState } from "react";
import { useApp } from "../lib/app-context";
import { words, type Stage } from "../lib/sample-data";
import { PageHead, StageMeter, stageName } from "../components/bits";

const PAGE = 6;

export function Words() {
  const { t } = useApp();
  const [filter, setFilter] = useState<Stage | "all">("all");
  const [expanded, setExpanded] = useState(false);

  const list = useMemo(() => (filter === "all" ? words : words.filter((w) => w.stage === filter)), [filter]);
  const shown = expanded ? list : list.slice(0, PAGE);
  const filters: (Stage | "all")[] = ["all", 1, 2, 3, 4];

  return (
    <>
      <PageHead title={t.navWords} intro={t.wordsIntro}>
        <p className="muted small">{t.onlyYou}</p>
      </PageHead>

      <div className="filters" role="group" aria-label={t.navWords}>
        {filters.map((f) => (
          <button
            key={f}
            type="button"
            className="pill"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              setExpanded(false);
            }}
          >
            {f === "all" ? t.filterAll : stageName(t, f)}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <p className="empty">{t.noWordsInStage}</p>
      ) : (
        <ul className="word-grid">
          {shown.map((w) => (
            <li key={w.id} className="word-card">
              <div className="row-between">
                <span className="word-en">{w.word}</span>
                <StageMeter stage={w.stage} />
              </div>
              <span className="word-native">{w.native}</span>
              <span className="muted small">
                {stageName(t, w.stage)} · {t.neededCount(w.timesNeeded)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {list.length > PAGE && (
        <button type="button" className="btn small-btn" onClick={() => setExpanded((e) => !e)}>
          {expanded ? t.showLess : t.showMore}
        </button>
      )}
    </>
  );
}
