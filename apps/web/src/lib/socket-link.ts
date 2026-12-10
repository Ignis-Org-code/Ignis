// A WebSocket that comes back by itself. The live meeting uses it so a dropped connection (wifi
// hiccup, laptop sleep, API restart) does not end the meeting: it retries with growing waits and
// tells the caller what state it is in. Audio sent while the link is down is not queued: the caller
// checks `isOpen()` and drops it, so only what is said after the return is transcribed.

/** Close codes the API uses to say "this meeting cannot continue here": do not retry. */
export const FINAL_CLOSE_CODES = new Set([4404, 4409, 4410]);

/**
 * Thrown by `url()` when the meeting can no longer be joined (deleted, or no longer live):
 * the link stops and reports "rejected" instead of retrying.
 */
export class LinkRejected extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "LinkRejected";
  }
}

export type LinkState = "connecting" | "open" | "reconnecting" | "lost" | "rejected" | "closed";

export type LinkOptions = {
  /**
   * Address of the socket. Called before every attempt, so it can fetch a fresh one-time ticket.
   * If it fails the attempt counts as a dropped connection; `LinkRejected` stops the link.
   */
  url: () => string | Promise<string>;
  onMessage: (data: string) => void;
  onState: (state: LinkState, info?: { code?: number }) => void;
  /** Waits between attempts, last one repeated. */
  delaysMs?: number[];
  /** Stop trying this long after the first drop. */
  giveUpMs?: number;
  WebSocketImpl?: typeof WebSocket;
};

export type Link = {
  /** Resolves when the first connection opens, rejects if it cannot. */
  start: () => Promise<void>;
  isOpen: () => boolean;
  send: (data: string | ArrayBufferLike | Uint8Array) => boolean;
  /** Hangs up for good (no retry). */
  close: () => void;
  /** Buffered bytes on the current socket, to let the caller skip frames when the network is slow. */
  buffered: () => number;
};

export function createLink(opts: LinkOptions): Link {
  const delays = opts.delaysMs ?? [1000, 2000, 4000, 8000];
  const giveUpMs = opts.giveUpMs ?? 120_000;
  const WS = opts.WebSocketImpl ?? WebSocket;
  let ws: WebSocket | null = null;
  let stopped = false;
  let droppedAt = 0;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // A plain string connects right away; a promise (a ticket being fetched) is awaited first.
  function open(first: boolean): Promise<void> {
    let url: string | Promise<string>;
    try {
      url = opts.url();
    } catch (err) {
      return failed(err, first);
    }
    if (typeof url === "string") return connect(url, first);
    return url.then(
      (u) => (stopped ? undefined : connect(u, first)),
      (err: unknown) => failed(err, first),
    );
  }

  /** The address could not be had: stop for good, fail the first start, or count it as a drop. */
  function failed(err: unknown, first: boolean): Promise<void> {
    if (err instanceof LinkRejected) {
      stopped = true;
      if (!first) opts.onState("rejected");
      return Promise.reject(err);
    }
    if (first) return Promise.reject(err instanceof Error ? err : new Error("socket"));
    retry();
    return Promise.resolve();
  }

  const connect = (url: string, first: boolean) =>
    new Promise<void>((resolve, reject) => {
      const sock = new WS(url);
      sock.binaryType = "arraybuffer";
      ws = sock;
      let opened = false;
      sock.addEventListener("open", () => {
        opened = true;
        attempt = 0;
        droppedAt = 0;
        opts.onState("open");
        resolve();
      });
      sock.addEventListener("message", (e) => {
        if (typeof e.data === "string") opts.onMessage(e.data);
      });
      sock.addEventListener("close", (e) => {
        if (ws !== sock) return;
        if (stopped) return opts.onState("closed", { code: e.code });
        if (!opened && first) return reject(new Error("socket"));
        if (e.code === 1000) {
          // The server hung up on purpose (the meeting ended).
          stopped = true;
          return opts.onState("closed", { code: e.code });
        }
        if (FINAL_CLOSE_CODES.has(e.code)) {
          stopped = true;
          return opts.onState("rejected", { code: e.code });
        }
        retry();
      });
    });

  function retry() {
    if (stopped) return;
    if (!droppedAt) droppedAt = Date.now();
    const wait = delays[Math.min(attempt, delays.length - 1)]!;
    if (Date.now() - droppedAt + wait > giveUpMs) {
      stopped = true;
      return opts.onState("lost");
    }
    attempt++;
    opts.onState("reconnecting");
    timer = setTimeout(() => void open(false).catch(() => {}), wait);
  }

  return {
    start: () => {
      opts.onState("connecting");
      return open(true);
    },
    isOpen: () => ws?.readyState === WS.OPEN,
    send(data) {
      if (ws?.readyState !== WS.OPEN) return false;
      ws.send(data as string);
      return true;
    },
    buffered: () => ws?.bufferedAmount ?? 0,
    close() {
      stopped = true;
      clearTimeout(timer);
      if (ws && ws.readyState <= WS.OPEN) ws.close();
    },
  };
}
