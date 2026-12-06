import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWatcher } from "./watch";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("summary watcher", () => {
  it("tells once when a watched meeting becomes ready, and stops asking when nothing is left", async () => {
    let status: "processing" | "ready" = "processing";
    const list = vi.fn(async () => [{ id: "a", status }]);
    const notify = vi.fn();
    const w = createWatcher({ list, notify, intervalMs: 5000 });
    w.watch("a");
    const stop = await w.start();
    list.mockClear();

    await vi.advanceTimersByTimeAsync(5000);
    expect(notify).not.toHaveBeenCalled();
    status = "ready";
    await vi.advanceTimersByTimeAsync(5000);
    expect(notify).toHaveBeenCalledExactlyOnceWith("ready", "a");

    list.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(list).not.toHaveBeenCalled(); // nothing to wait for: no requests
    stop();
  });

  it("picks up meetings still being prepared after a reload, and reports failures", async () => {
    let status: "processing" | "failed" = "processing";
    const notify = vi.fn();
    const w = createWatcher({ list: async () => [{ id: "b", status }], notify });
    await w.start();
    expect(w.size()).toBe(1);
    status = "failed";
    await vi.advanceTimersByTimeAsync(5000);
    expect(notify).toHaveBeenCalledWith("failed", "b");
  });

  it("survives a failed request", async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([{ id: "c", status: "ready" }]);
    const notify = vi.fn();
    const w = createWatcher({ list, notify });
    w.watch("c");
    await w.tick();
    expect(notify).not.toHaveBeenCalled();
    await w.tick();
    expect(notify).toHaveBeenCalledWith("ready", "c");
  });
});
