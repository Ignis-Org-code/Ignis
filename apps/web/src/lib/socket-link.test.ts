import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLink, LinkRejected, type LinkState } from "./socket-link";

/** Just enough of a WebSocket: the test decides when it opens and closes. */
class FakeWs {
  static instances: FakeWs[] = [];
  static OPEN = 1;
  readyState = 0;
  bufferedAmount = 0;
  binaryType = "";
  sent: unknown[] = [];
  private on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string) {
    FakeWs.instances.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    (this.on[type] ??= []).push(fn);
  }
  send(d: unknown) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
  }
  // test controls
  open() {
    this.readyState = 1;
    this.on.open?.forEach((f) => f({}));
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.on.close?.forEach((f) => f({ code }));
  }
  say(data: string) {
    this.on.message?.forEach((f) => f({ data }));
  }
}

const setup = (giveUpMs?: number) => {
  const states: LinkState[] = [];
  const messages: string[] = [];
  const link = createLink({
    url: () => "ws://x/meeting",
    onMessage: (d) => messages.push(d),
    onState: (s) => states.push(s),
    giveUpMs,
    WebSocketImpl: FakeWs as unknown as typeof WebSocket,
  });
  const started = link.start();
  FakeWs.instances.at(-1)!.open();
  return { link, states, messages, started };
};

beforeEach(() => {
  FakeWs.instances = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("socket link", () => {
  it("comes back after a drop, waiting 1 s, then 2 s", async () => {
    const { link, states, messages, started } = setup();
    await started;
    FakeWs.instances[0]!.drop();
    expect(states.at(-1)).toBe("reconnecting");
    expect(link.send("audio")).toBe(false); // nothing is queued while down

    vi.advanceTimersByTime(999);
    expect(FakeWs.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWs.instances).toHaveLength(2);
    FakeWs.instances[1]!.drop(); // second attempt fails too
    vi.advanceTimersByTime(1999);
    expect(FakeWs.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWs.instances).toHaveLength(3);

    FakeWs.instances[2]!.open();
    expect(states.at(-1)).toBe("open");
    FakeWs.instances[2]!.say('{"type":"ready"}');
    expect(messages).toEqual(['{"type":"ready"}']);
    expect(link.send("audio")).toBe(true);
  });

  it("gives up after the limit and says so", async () => {
    const { states, started } = setup(10_000);
    await started;
    FakeWs.instances[0]!.drop();
    for (let i = 0; i < 6 && states.at(-1) !== "lost"; i++) {
      vi.advanceTimersByTime(8000);
      FakeWs.instances.at(-1)!.drop();
    }
    expect(states.at(-1)).toBe("lost");
    const n = FakeWs.instances.length;
    vi.advanceTimersByTime(60_000);
    expect(FakeWs.instances).toHaveLength(n);
  });

  it.each([4404, 4409, 4410])("does not retry after close code %i", async (code) => {
    const { states, started } = setup();
    await started;
    FakeWs.instances[0]!.drop(code);
    expect(states.at(-1)).toBe("rejected");
    vi.advanceTimersByTime(60_000);
    expect(FakeWs.instances).toHaveLength(1);
  });

  it("does not reconnect after the caller closes it, and rejects if the first connection fails", async () => {
    const a = setup();
    await a.started;
    a.link.close();
    FakeWs.instances[0]!.drop(1000);
    vi.advanceTimersByTime(60_000);
    expect(FakeWs.instances).toHaveLength(1);

    FakeWs.instances = [];
    const link = createLink({
      url: () => "ws://x",
      onMessage() {},
      onState() {},
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });
    const p = link.start();
    FakeWs.instances[0]!.drop(1006);
    await expect(p).rejects.toThrow();
  });

  it("asks for a new address before every attempt, reconnects included (#76)", async () => {
    let n = 0;
    const states: LinkState[] = [];
    const link = createLink({
      url: async () => `ws://x/meeting?token=t${++n}`,
      onMessage() {},
      onState: (s) => states.push(s),
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });
    const started = link.start();
    await vi.waitFor(() => expect(FakeWs.instances).toHaveLength(1));
    FakeWs.instances[0]!.open();
    await started;
    FakeWs.instances[0]!.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWs.instances.map((w) => w.url)).toEqual(["ws://x/meeting?token=t1", "ws://x/meeting?token=t2"]);
  });

  it("counts a failed ticket as a drop and tries again", async () => {
    let calls = 0;
    const link = createLink({
      url: async () => {
        calls++;
        if (calls === 2) throw new Error("network");
        return "ws://x";
      },
      onMessage() {},
      onState() {},
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });
    const started = link.start();
    await vi.waitFor(() => expect(FakeWs.instances).toHaveLength(1));
    FakeWs.instances[0]!.open();
    await started;
    FakeWs.instances[0]!.drop();
    await vi.advanceTimersByTimeAsync(1000); // ticket fails
    expect(FakeWs.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000); // next wait, ticket works
    expect(FakeWs.instances).toHaveLength(2);
  });

  it("stops and says rejected when the meeting can no longer be joined", async () => {
    let calls = 0;
    const states: LinkState[] = [];
    const link = createLink({
      url: async () => {
        if (++calls > 1) throw new LinkRejected("not_live");
        return "ws://x";
      },
      onMessage() {},
      onState: (s) => states.push(s),
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });
    const started = link.start();
    await vi.waitFor(() => expect(FakeWs.instances).toHaveLength(1));
    FakeWs.instances[0]!.open();
    await started;
    FakeWs.instances[0]!.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(states.at(-1)).toBe("rejected");
    expect(FakeWs.instances).toHaveLength(1);
  });
});
