// Live meeting: opens the socket to the API, captures the microphone (and optionally a tab's audio),
// sends 16 kHz PCM and turns what comes back into the state the card and the room page show.
//
// Wire format (see apps/api/src/live/gateway.ts):
//   up   binary [channel 0 = me | 1 = others][PCM s16le mono 16 kHz]   text {"type":"meeting.end"|"hint.request"|"hint.accept"}
//   down segment.partial, segment.final, hint.started, hint.result, meeting.ended, error
import { http } from "./http";
import { setMeeting, updateMeeting, type LiveHint } from "./ignis";

type Event =
  | { type: "ready" }
  | { type: "segment.partial"; speaker: "me" | "others"; text: string }
  | { type: "segment.final"; segment: { id: string; speaker: "me" | "others"; text: string; startMs: number } }
  | { type: "hint.started" }
  | {
      type: "hint.result";
      trigger: "auto" | "manual";
      hint: { id: string; trigger: "auto" | "manual"; atMs: number; suggestions: { suggestion: string; gloss_pt: string }[] } | null;
    }
  | { type: "meeting.ended"; status: string }
  | { type: "error"; code: string };

type Capture = { stop: () => void };
let socket: WebSocket | null = null;
let captures: Capture[] = [];
let ctx: AudioContext | null = null;
let onEnded: ((meetingId: string) => void) | null = null;
let currentId: string | null = null;

export type StartOptions = {
  language: "en" | "pt";
  /**
   * The tab/system audio request (the "others" channel), already started by the caller with
   * `grabTabAudio()` inside the click, because browsers only open that picker right after a click.
   */
  tabAudio?: Promise<MediaStream | null>;
  onEnded: (meetingId: string) => void;
};

/** Creates the meeting (with consent), opens the microphone and the socket. Must run from a click. */
export async function startLiveMeeting(opts: StartOptions): Promise<void> {
  if (socket) return;
  onEnded = opts.onEnded;
  const { meeting } = await http<{ meeting: { id: string } }>("POST", "/meetings", { consent: true, meetingLang: opts.language });
  currentId = meeting.id;
  setMeeting({
    id: meeting.id,
    startedAt: Date.now(),
    hints: [],
    finding: false,
    segments: [],
    partial: {},
    phase: "connecting",
    error: null,
  });

  try {
    const tabStream = opts.tabAudio ? await opts.tabAudio : null;
    if (opts.tabAudio && !tabStream) updateMeeting((m) => ({ ...m, error: "tab_audio_missing" }));
    const micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    ctx = new AudioContext();
    await ctx.resume(); // created after awaits, so the browser may have left it suspended
    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}pcm-worklet.js`);

    const ws = openSocket(meeting.id);
    socket = ws;
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("socket")), { once: true });
    });

    captures.push(pipe(ctx, micStream, 0, ws));
    if (tabStream) captures.push(pipe(ctx, tabStream, 1, ws));
    updateMeeting((m) => ({ ...m, phase: "live" }));
  } catch (err) {
    teardown();
    setMeeting(null);
    // Nothing was captured: remove the empty meeting so it does not clutter the list.
    void http("DELETE", `/meetings/${meeting.id}`).catch(() => {});
    throw err;
  }
}

export async function grabTabAudio(): Promise<MediaStream | null> {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    s.getVideoTracks().forEach((t) => t.stop()); // only the sound is used
    if (s.getAudioTracks().length === 0) return null; // shared without "share audio"
    return s;
  } catch {
    return null; // refused: the meeting goes on with the microphone only
  }
}

function openSocket(meetingId: string): WebSocket {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/api/ws/meetings/${meetingId}`);
  ws.binaryType = "arraybuffer";
  ws.addEventListener("message", (e) => {
    if (typeof e.data !== "string") return;
    try {
      handle(JSON.parse(e.data) as Event, meetingId);
    } catch {
      /* ignore a frame we do not understand */
    }
  });
  ws.addEventListener("close", () => {
    if (socket === ws) {
      // Dropped without the person ending it.
      updateMeeting((m) => (m.phase === "ending" ? m : { ...m, error: "connection_lost" }));
    }
  });
  return ws;
}

function handle(ev: Event, meetingId: string) {
  switch (ev.type) {
    case "segment.partial":
      updateMeeting((m) => ({ ...m, partial: { ...m.partial, [ev.speaker]: ev.text } }));
      break;
    case "segment.final":
      updateMeeting((m) => ({
        ...m,
        segments: [...m.segments, ev.segment],
        partial: { ...m.partial, [ev.segment.speaker]: undefined },
      }));
      break;
    case "hint.started":
      updateMeeting((m) => ({ ...m, finding: true }));
      break;
    case "hint.result": {
      const h = ev.hint;
      updateMeeting((m) => {
        if (!h || !h.suggestions[0]) return { ...m, finding: false };
        const [first, ...rest] = h.suggestions;
        const hint: LiveHint = {
          id: h.id,
          suggestion: first!.suggestion,
          gloss: first!.gloss_pt,
          others: rest.map((r) => ({ suggestion: r.suggestion, gloss: r.gloss_pt })),
          trigger: h.trigger,
          atMs: h.atMs,
        };
        return { ...m, finding: false, hints: [...m.hints, hint] };
      });
      break;
    }
    case "error":
      updateMeeting((m) => ({ ...m, finding: false, error: ev.code }));
      break;
    case "meeting.ended": {
      const cb = onEnded;
      teardown();
      setMeeting(null);
      cb?.(meetingId);
      break;
    }
  }
}

function pipe(audio: AudioContext, stream: MediaStream, channel: 0 | 1, ws: WebSocket): Capture {
  const src = audio.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(audio, "pcm-downsampler");
  node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
    if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 1_000_000) return; // drop rather than lag behind
    const frame = new Uint8Array(1 + e.data.byteLength);
    frame[0] = channel;
    frame.set(new Uint8Array(e.data), 1);
    ws.send(frame);
  };
  // Some browsers only run a worklet node that reaches the destination. A zero-gain stage makes it
  // reach it without playing anything back.
  const mute = audio.createGain();
  mute.gain.value = 0;
  src.connect(node);
  node.connect(mute).connect(audio.destination);
  return {
    stop() {
      src.disconnect();
      node.disconnect();
      mute.disconnect();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

function teardown() {
  captures.forEach((c) => c.stop());
  captures = [];
  void ctx?.close();
  ctx = null;
  const ws = socket;
  socket = null;
  if (ws && ws.readyState <= WebSocket.OPEN) ws.close();
}

/** The person asked for a word (manual hint). */
export function askForHint() {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "hint.request" }));
}

/** The person used a suggestion. */
export function acceptHint(hintId: string) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "hint.accept", hintId }));
}

/** Stops listening and asks the server to close the meeting and queue the summary. */
export function endMeeting() {
  captures.forEach((c) => c.stop()); // stop sending audio now, the server flushes what it has
  captures = [];
  updateMeeting((m) => ({ ...m, phase: "ending" }));
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "meeting.end" }));
  else {
    // Socket already gone: close the meeting over HTTP and leave.
    const id = currentId;
    teardown();
    setMeeting(null);
    if (id) void http("POST", `/meetings/${id}/end`).finally(() => onEnded?.(id));
  }
}
