import { useMemo, useState } from "react";
import { useApp } from "../lib/app-context";
import { type Stage } from "../lib/sample-data";
import { getWords } from "../lib/insights";
import { PageHead, StageMeter, stageName } from "../components/bits";

const PAGE = 6;

export function Words() {
  const { t } = useApp();
  const [filter, setFilter] = useState<Stage | "all">("all");
  const [expanded, setExpanded] = useState(false);
  const words = useMemo(getWords, []);

  const list = useMemo(() => (filter === "all" ? words : words.filter((w) => w.stage === filter)), [filter, words]);
  const shown = expanded ? list : list.slice(0, PAGE);
  const filters: (Stage | "all")[] = ["all", 1, 2, 3, 4];

  const head = (
    <PageHead title={t.navWords} intro={t.wordsIntro}>
      <p className="muted small">{t.onlyYou}</p>
    </PageHead>
  );

  // New account: no stage filters over an empty list, just say where words come from.
  if (words.length === 0) {
    return (
      <>
        {head}
        <p className="empty">{t.noWordsYet}</p>
      </>
    );
  }

  return (
    <>
      {head}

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
