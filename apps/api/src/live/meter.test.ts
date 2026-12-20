import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMeter, percentile } from "./meter.js";

describe("percentile", () => {
  it("is the nearest rank, and null with no data", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect([percentile(hundred, 50), percentile(hundred, 95)]).toEqual([50, 95]);
    expect([percentile([7], 95), percentile([], 95)]).toEqual([7, null]);
  });
});

describe("meter", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const call = (m: ReturnType<typeof createMeter>, n = 1) => {
    for (let i = 0; i < n; i++) {
      m.callStarted();
      m.callEnded();
    }
  };

  it("holds drafts for a whole minute after too many calls in one", () => {
    const m = createMeter({ limits: { callsPerMin: 3 } });
    call(m, 2);
    expect(m.limit()).toBeNull();
    vi.advanceTimersByTime(30_000);
    call(m);
    expect(m.limit()).toBe("per_minute");
    vi.advanceTimersByTime(59_000); // the first calls are over a minute old, but the rest is not over
    expect(m.limit()).toBe("per_minute");
    vi.advanceTimersByTime(1000);
    expect(m.limit()).toBeNull();
  });

  it("holds drafts for good after too many calls in the meeting, counting those before a restart", () => {
    const m = createMeter({
      limits: { callsPerMeeting: 10 },
      before: { calls: 9, inputTokens: 0, outputTokens: 0, chars: 0, seconds: 0 },
    });
    expect(m.limit()).toBeNull();
    call(m);
    vi.advanceTimersByTime(3_600_000);
    expect(m.limit()).toBe("per_meeting");
  });

  it("counts only the time translation was on", () => {
    const m = createMeter({ limits: { maxMinutes: 1 } });
    m.run();
    vi.advanceTimersByTime(40_000);
    m.run(); // again, e.g. a second socket
    m.pause();
    m.pause();
    vi.advanceTimersByTime(600_000);
    expect(m.outOfTime()).toBe(false);
    expect(m.counts().seconds).toBe(40);
    m.run();
    vi.advanceTimersByTime(20_000);
    expect(m.outOfTime()).toBe(true);
  });

  it("gives each second to exactly one save", () => {
    const m = createMeter();
    m.run();
    const saved = [];
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(700);
      saved.push(m.take().delta?.seconds ?? 0);
    }
    expect(saved).toEqual([0, 1, 1, 0]); // 2.8 s
  });

  it("waits for calls in flight before the last count", async () => {
    const m = createMeter();
    m.callStarted();
    let idle = false;
    void m.idle().then(() => (idle = true));
    await Promise.resolve();
    expect(idle).toBe(false);
    m.used({ provider: "p", model: "m", inputTokens: 5, outputTokens: 1 });
    m.callEnded();
    await Promise.resolve();
    expect(idle).toBe(true);
    expect(m.take().delta).toMatchObject({ calls: 1, inputTokens: 5, outputTokens: 1, provider: "p", model: "m" });
  });

  it("reports the latency of drafts and lines", () => {
    const m = createMeter();
    for (const ms of [900, 1000, 1100]) m.draftLatency(ms);
    m.lineLatency(0);
    expect(m.report()).toMatchObject({ drafts: 3, firstCharP50: 1000, firstCharP95: 1100, lines: 1, lineP50: 0, lineP95: 0 });
  });
});
