// Tells the person, on any page, when a meeting they ended has its summary (or failed to get one).
// The API has no push for this, so it asks for the list every few seconds, but only while there is
// something to wait for.
import { listMeetings } from "./api";
import { pushToast } from "./ignis";
import { href } from "./router";

type Item = { id: string; status: "live" | "processing" | "ready" | "failed" };

export type WatcherDeps = {
  list: () => Promise<Item[]>;
  notify: (kind: "ready" | "failed", id: string) => void;
  intervalMs?: number;
};

export function createWatcher(deps: WatcherDeps) {
  const waiting = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;

  async function tick() {
    if (busy || waiting.size === 0) return;
    busy = true;
    try {
      const items = await deps.list();
      for (const it of items) {
        if (waiting.has(it.id) && (it.status === "ready" || it.status === "failed")) {
          waiting.delete(it.id);
          deps.notify(it.status, it.id);
        }
      }
    } catch {
      /* offline for a moment: the next tick tries again */
    } finally {
      busy = false;
    }
  }

  return {
    /** Start waiting for this meeting's summary. */
    watch(id: string) {
      waiting.add(id);
    },
    size: () => waiting.size,
    /** Adds every meeting that is still being prepared (after a reload), then keeps checking. */
    async start() {
      try {
        for (const it of await deps.list()) if (it.status === "processing") waiting.add(it.id);
      } catch {
        /* the periodic check will pick them up */
      }
      timer = setInterval(() => void tick(), deps.intervalMs ?? 5000);
      return () => clearInterval(timer);
    },
    tick,
  };
}

export const watcher = createWatcher({
  list: listMeetings,
  notify(kind, id) {
    // Already looking at that report: the page itself shows it.
    if (window.location.hash.includes(id)) return;
    pushToast({ key: kind === "ready" ? "toastReady" : "toastFailed", href: href(`reports/${id}`) });
  },
});
export const watchMeeting = (id: string) => watcher.watch(id);
