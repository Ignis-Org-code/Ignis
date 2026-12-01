import type { ReactNode } from "react";
import { useApp } from "../lib/app-context";
import type { Stage } from "../lib/sample-data";

/** The four-bar flame mark from the deck. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="14" width="5" height="15" rx="2.5" />
      <rect x="10" y="4" width="5" height="25" rx="2.5" />
      <rect x="17" y="9" width="5" height="20" rx="2.5" />
      <rect x="24" y="17" width="5" height="12" rx="2.5" />
    </svg>
  );
}

export function Wordmark({ full = false }: { full?: boolean }) {
  return (
    <span className="wordmark">
      <Mark />
      <span>
        <b>ignis</b>
        {full && <span className="wordmark-talks">talks</span>}
      </span>
    </span>
  );
}

/** Four segments, one per stage a word passes through. Filled up to the word's stage. */
export function StageMeter({ stage }: { stage: Stage }) {
  const { t } = useApp();
  return (
    <span className="meter" role="img" aria-label={`${t.stageOf(stage)}: ${stageName(t, stage)}`} data-stage={stage}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={i <= stage ? "on" : ""} style={{ ["--i" as string]: i }} />
      ))}
    </span>
  );
}

export function stageName(t: ReturnType<typeof useApp>["t"], s: Stage) {
  return [t.stage0, t.stage1, t.stage2, t.stage3, t.stage4][s];
}

export function PageHead({ title, intro, children }: { title: string; intro?: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {intro && <p className="muted">{intro}</p>}
      {children}
    </header>
  );
}

export const Icon = {
  menu: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  ),
  close: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  sun: (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  moon: (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </svg>
  ),
  chevron: (
    <svg
      className="chev"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
  back: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M15 6l-6 6 6 6" />
    </svg>
  ),
};
