// Small, testable pieces of the live capture: what a failed getUserMedia means, and whether a
// microphone has gone quiet. The browser plumbing that uses them lives in live.ts.

export type CaptureErrorCode = "mic_denied" | "mic_missing" | "mic_busy" | "audio_failed";

export class CaptureError extends Error {
  constructor(readonly code: CaptureErrorCode) {
    super(code);
    this.name = "CaptureError";
  }
}

/** Names what went wrong when the microphone could not be opened. */
export function micErrorCode(err: unknown): CaptureErrorCode {
  const name = (err as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "mic_denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "mic_missing";
  if (name === "NotReadableError" || name === "AbortError") return "mic_busy";
  return "audio_failed";
}

/** Peak level of 16-bit PCM, 0 to 1. */
export function peak(pcm: Int16Array): number {
  let max = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.abs(pcm[i]!);
    if (v > max) max = v;
  }
  return max / 32768;
}

/**
 * Tells when nothing but silence has come for `quietMs`. `feed` returns true/false only when the
 * answer changes (true = now silent), so the caller reacts once per change.
 */
export function createSilenceWatch(opts: { quietMs?: number; threshold?: number } = {}) {
  const quietMs = opts.quietMs ?? 30_000;
  const threshold = opts.threshold ?? 0.01;
  let lastVoice: number | null = null;
  let silent = false;
  return {
    feed(pcm: Int16Array, nowMs: number): boolean | null {
      lastVoice ??= nowMs;
      if (peak(pcm) >= threshold) lastVoice = nowMs;
      const now = nowMs - lastVoice >= quietMs;
      if (now === silent) return null;
      silent = now;
      return now;
    },
    reset() {
      lastVoice = null;
      silent = false;
    },
  };
}
