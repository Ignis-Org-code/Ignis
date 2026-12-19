// The live meeting's keyboard shortcuts, listed and changeable (#97).
import { useState } from "react";
import { useApp } from "../lib/app-context";
import { defaultShortcuts, fromKey, isTaken, setShortcuts, shortcutText, useShortcuts, type ShortcutAction } from "../lib/shortcuts";

export function ShortcutsPanel() {
  const { t } = useApp();
  const all = useShortcuts();
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const actions: [ShortcutAction, string][] = [
    ["translate", t.shortcutTranslate],
    ["hint", t.getHint],
  ];
  return (
    <section className="panel" aria-labelledby="keys-h">
      <h2 id="keys-h" className="panel-title">
        {t.shortcutsTitle}
      </h2>
      <p className="muted small">{t.shortcutsIntro}</p>
      <ul className="shortcut-list">
        {actions.map(([action, label]) => (
          <li key={action}>
            <span>{label}</span>
            <button
              type="button"
              className="btn small-btn"
              aria-label={`${label}: ${recording === action ? t.shortcutPress : shortcutText(all[action], t.shortcutSpace)}`}
              onClick={() => {
                setProblem(null);
                setRecording(action);
              }}
              onBlur={() => setRecording(null)}
              onKeyDown={(e) => {
                if (recording !== action || e.key === "Tab") return;
                e.preventDefault();
                e.stopPropagation(); // the old shortcut must not fire while a new one is chosen
                if (e.key === "Escape") return setRecording(null);
                if (["Alt", "Control", "Shift", "Meta"].includes(e.key)) return;
                const s = fromKey(e.nativeEvent);
                if (!s) return setProblem(t.shortcutInvalid);
                if (isTaken(all, action, s)) return setProblem(t.shortcutTaken);
                setShortcuts({ ...all, [action]: s });
                setProblem(null);
                setRecording(null);
              }}
            >
              {recording === action ? t.shortcutPress : <kbd>{shortcutText(all[action], t.shortcutSpace)}</kbd>}
            </button>
          </li>
        ))}
        <li>
          <span>{t.shortcutUseWord}</span>
          <kbd>Alt+1…3</kbd>
        </li>
      </ul>
      {problem && (
        <p className="error small" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="link-btn small" onClick={() => setShortcuts(defaultShortcuts)}>
        {t.shortcutsReset}
      </button>
    </section>
  );
}
