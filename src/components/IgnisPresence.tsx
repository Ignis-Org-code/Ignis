// The floating presence pill: appears at the bottom of the screen while Ignis is thinking.
// During a meeting the live card takes over, so the pill steps aside.
import { useEffect, useState } from "react";
import { useApp } from "../lib/app-context";
import { useIgnis, type JobKind } from "../lib/ignis";

export type FlameState = "rest" | "listening" | "speaking" | "thinking" | "found";

/** The four-bar mark, animated. Bar heights match the static logo so it settles into the brand mark. */
export function FlameMark({ state, size = 22 }: { state: FlameState; size?: number }) {
  return (
    <span className={`flame flame-${state}`} style={{ ["--flame" as string]: `${size}px` }} aria-hidden="true">
      <span className="flame-glow" />
      {[15, 25, 20, 12].map((h, i) => (
        <span key={i} className="flame-bar" style={{ ["--h" as string]: h / 29, ["--i" as string]: i }} />
      ))}
    </span>
  );
}

/** Keeps something mounted for `ms` after it turns off, so it can play its exit. */
export function useLinger(on: boolean, ms = 240) {
  const [shown, setShown] = useState(on);
  useEffect(() => {
    if (on) {
      setShown(true);
      return;
    }
    const id = setTimeout(() => setShown(false), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return shown;
}

export function IgnisPresence() {
  const { t } = useApp();
  const { jobs, meeting } = useIgnis();
  const job: JobKind | undefined = jobs[jobs.length - 1];
  const active = !!job && !meeting;
  const mounted = useLinger(active);

  // Keep the last label during the exit so the text doesn't vanish before the pill does.
  const [label, setLabel] = useState("");
  useEffect(() => {
    if (job) setLabel(job === "summary" ? t.thinkingSummary : job === "practice" ? t.thinkingPractice : t.thinkingHint);
  }, [job, t]);

  return (
    <>
      <p className="sr-only" role="status" aria-live="polite">
        {active ? label : ""}
      </p>
      {mounted && (
        <div className={`presence ${active ? "in" : "out"}`} aria-hidden="true">
          <FlameMark state="thinking" />
          <span className="presence-label">{label}</span>
        </div>
      )}
    </>
  );
}
