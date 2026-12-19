// The live meeting client with a fake microphone, AudioContext and WebSocket (#72).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeWs {
  static OPEN = 1;
  static instances: FakeWs[] = [];
  readyState = 0;
  bufferedAmount = 0;
  binaryType = "";
  sent: unknown[] = [];
  private on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string) {
    FakeWs.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.on.open?.forEach((f) => f({}));
    });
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
  drop() {
    this.readyState = 3;
    this.on.close?.forEach((f) => f({ code: 1006 }));
  }
  say(ev: object) {
    this.on.message?.forEach((f) => f({ data: JSON.stringify(ev) }));
  }
}

const track = () => ({ stop: vi.fn(), addEventListener: vi.fn() });
const stream = () => {
  const t = track();
  return { getTracks: () => [t], getAudioTracks: () => [t], getVideoTracks: () => [] };
};
const node = () => ({ connect: vi.fn((n: unknown) => n), disconnect: vi.fn() });

let addModule: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  FakeWs.instances = [];
  addModule = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("WebSocket", FakeWs);
  vi.stubGlobal("location", { protocol: "http:", host: "localhost:5173" });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream()) } });
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      destination = {};
      audioWorklet = { addModule };
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      addEventListener = vi.fn();
      removeEventListener = vi.fn();
      createMediaStreamSource = vi.fn(node);
      createGain = () => ({ ...node(), gain: { value: 1 } });
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null };
      connect = vi.fn((n: unknown) => n);
      disconnect = vi.fn();
    },
  );
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/meetings" && init?.method === "POST") return new Response(JSON.stringify({ meeting: { id: "m1" } }), { status: 201 });
    if (url === "/api/meetings/m1/ws-token") return new Response(JSON.stringify({ token: "tk", expiresInS: 60 }));
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

/** Starts a meeting and returns the module, the store and the open socket. */
async function started() {
  const live = await import("./live");
  const ignis = await import("./ignis");
  const onEnded = vi.fn();
  await live.startLiveMeeting({ language: "en", onEnded });
  return { live, meeting: () => ignis.getMeetingNow(), ws: FakeWs.instances[0]!, onEnded };
}

describe("live meeting client", () => {
  it("connects with a ticket and goes live", async () => {
    const { meeting, ws } = await started();
    expect(ws.url).toBe("ws://localhost:5173/api/ws/meetings/m1?token=tk");
    expect(meeting()?.phase).toBe("live");
  });

  it("shows a partial sentence, then replaces it with the final one", async () => {
    const { meeting, ws } = await started();
    ws.say({ type: "segment.partial", speaker: "me", text: "I finish the" });
    expect(meeting()?.partial.me).toBe("I finish the");
    ws.say({ type: "segment.final", segment: { id: "s1", speaker: "me", text: "I finished the slides.", startMs: 0 } });
    expect(meeting()?.partial.me).toBeUndefined();
    expect(meeting()?.segments.map((s) => s.text)).toEqual(["I finished the slides."]);
  });

  it("stops 'finding' without adding a hint when the result is empty", async () => {
    const { meeting, ws } = await started();
    ws.say({ type: "hint.started" });
    expect(meeting()?.finding).toBe(true);
    ws.say({ type: "hint.result", trigger: "manual", hint: null });
    expect(meeting()?.finding).toBe(false);
    expect(meeting()?.hints).toEqual([]);
  });

  it("keeps a hint with its alternatives, and accepting it tells the server once", async () => {
    const { live, meeting, ws } = await started();
    ws.say({
      type: "hint.result",
      trigger: "auto",
      hint: {
        id: "h1",
        trigger: "auto",
        atMs: 900,
        suggestions: [
          { suggestion: "postpone", gloss_pt: "adiar" },
          { suggestion: "delay", gloss_pt: "atrasar" },
        ],
      },
    });
    expect(meeting()?.hints[0]).toMatchObject({ id: "h1", suggestion: "postpone", others: [{ suggestion: "delay", gloss: "atrasar" }] });
    live.acceptHint("h1", "delay");
    live.acceptHint("h1", "postpone");
    expect(meeting()?.hints[0]?.used).toBe("delay");
    expect(ws.sent.filter((d) => typeof d === "string")).toEqual(['{"type":"hint.accept","hintId":"h1"}']);
  });

  it("shows an error the server reports", async () => {
    const { meeting, ws } = await started();
    ws.say({ type: "error", code: "stt_unavailable" });
    expect(meeting()?.error).toBe("stt_unavailable");
  });

  it("goes to the report when the meeting ends", async () => {
    const { meeting, ws, onEnded } = await started();
    ws.say({ type: "meeting.ended", status: "processing" });
    expect(onEnded).toHaveBeenCalledWith("m1");
    expect(meeting()).toBeNull();
  });

  const asked = (ws: FakeWs) => ws.sent.filter((d) => typeof d === "string" && d.includes("translation."));

  it("switches translation on only when the server says so, and off again (#99)", async () => {
    const { live, meeting, ws } = await started();
    ws.say({ type: "ready", elapsedMs: 0, translation: { on: false, direction: "others_to_native" }, diarization: true });
    live.toggleTranslation();
    live.toggleTranslation(); // still waiting: a second click does nothing
    expect(asked(ws)).toEqual(['{"type":"translation.start","direction":"others_to_native"}']);
    expect(meeting()?.translation).toMatchObject({ on: false, pending: "start" });
    ws.say({ type: "translation.state", on: true, direction: "others_to_native" });
    expect(meeting()?.translation).toMatchObject({ on: true, pending: null });
    live.toggleTranslation();
    expect(asked(ws).at(-1)).toBe('{"type":"translation.stop"}');
  });

  it("gives up on a click the server never answers", async () => {
    const { live, meeting } = await started();
    vi.useFakeTimers();
    try {
      live.toggleTranslation();
      vi.advanceTimersByTime(live.TRANSLATION_ANSWER_MS);
      expect(meeting()?.translation).toMatchObject({ on: false, pending: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes from partials to the final translation, with voices and a merge", async () => {
    const { meeting, ws } = await started();
    ws.say({ type: "translation.state", on: true });
    ws.say({ type: "segment.partial", speaker: "others", speakerKey: null, utterance: "u1", text: "Sure" });
    ws.say({ type: "translation.partial", utterance: "u1", speakerKey: "others:2", text: "Claro", stableChars: 0 });
    ws.say({
      type: "segment.final",
      segment: { id: "s1", speaker: "others", speakerKey: "others:2", utterance: "u1", text: "Sure.", startMs: 10, endMs: 90 },
    });
    ws.say({ type: "translation.final", id: "t1", segmentId: "s1", utterance: "u1", speakerKey: "others:2", text: "Claro." });
    ws.say({ type: "speaker.merged", from: "others:2", to: "others:1" });
    ws.say({ type: "something.new", x: 1 });
    expect(meeting()?.translation.turns).toMatchObject([
      { original: "Sure.", translation: "Claro.", speakerKey: "others:1", status: "final" },
    ]);
    expect(meeting()?.segments[0]?.speakerKey).toBe("others:1");
  });

  it("restores translation from ready after a drop, without asking again", async () => {
    const { live, meeting, ws } = await started();
    live.toggleTranslation();
    ws.say({ type: "translation.state", on: true });
    ws.say({ type: "segment.partial", speaker: "others", speakerKey: "others:0", utterance: "u1", text: "We could" });
    vi.useFakeTimers();
    try {
      ws.drop();
      expect(meeting()?.phase).toBe("reconnecting");
      await vi.advanceTimersByTimeAsync(1500);
    } finally {
      vi.useRealTimers();
    }
    const back = FakeWs.instances[1]!;
    back.say({ type: "ready", elapsedMs: 5000, translation: { on: true, direction: "others_to_native" }, diarization: true });
    expect(meeting()).toMatchObject({ phase: "live", translation: { on: true, turns: [{ status: "cut", original: "We could" }] } });
    expect(asked(back)).toEqual([]);
  });

  it("keeps the meeting going on translation errors", async () => {
    const { meeting, ws } = await started();
    ws.say({ type: "translation.state", on: true });
    ws.say({ type: "error", code: "translation_failed" });
    ws.say({ type: "error", code: "translation_limit" });
    expect(meeting()).toMatchObject({ error: null, phase: "live", translation: { on: true, failures: 1, limited: true } });
    ws.say({ type: "error", code: "translation_unavailable", reason: "same_language" });
    expect(meeting()).toMatchObject({ error: null, translation: { on: false, unavailable: "same_language" } });
  });

  it("deletes the empty meeting when starting fails", async () => {
    addModule.mockRejectedValue(new Error("blocked"));
    const live = await import("./live");
    await expect(live.startLiveMeeting({ language: "en", onEnded() {} })).rejects.toMatchObject({ code: "audio_failed" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/meetings/m1", expect.objectContaining({ method: "DELETE" })));
    expect((await import("./ignis")).getMeetingNow()).toBeNull();
  });
});
