import { useId, type ReactNode } from "react";
import { useApp } from "../lib/app-context";
import type { Stage } from "../lib/sample-data";

/** The five-bar flame mark: slanted bars in a rounded flame silhouette, red-orange to orange. */
export function Mark({ size = 22 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className="mark" width={(size * 56) / 66} height={size} viewBox="0 0 56 66" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#c8380f" />
          <stop offset="0.55" stopColor="#ff5a26" />
          <stop offset="1" stopColor="#fd7a3a" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <circle cx="27.5" cy="36" r="28" />
        </clipPath>
      </defs>
      <g fill={`url(#${id}g)`} clipPath={`url(#${id}c)`}>
        <path d="M2 34 L10 28 V66 H2 Z" />
        <path d="M13 20 L21 12 V66 H13 Z" />
        <path d="M24 10 L32 2 V66 H24 Z" />
        <path d="M35 24 L43 16 V66 H35 Z" />
        <path d="M46 34 L53 28 V66 H46 Z" />
      </g>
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
  eye: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  eyeOff: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M4 4l16 16" />
    </svg>
  ),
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
