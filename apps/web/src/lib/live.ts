// Live meeting: opens the socket to the API, captures the microphone (and optionally a tab's audio),
// sends 16 kHz PCM and turns what comes back into the state the card and the room page show.
//
// Wire format (see apps/api/src/live/gateway.ts):
//   up   binary [channel 0 = me | 1 = others][PCM s16le mono 16 kHz]
//        text {"type":"meeting.end"|"hint.request"|"hint.accept"|"translation.start"|"translation.stop"}
//   down ready, segment.partial, segment.final, speaker.merged, hint.started, hint.result,
//        translation.state, translation.partial, translation.final, meeting.ended, error
// Events this version does not know are ignored.
//
// If the connection drops the meeting carries on: the socket comes back by itself (socket-link.ts)
// and audio said while it was down is dropped, not queued.
import { CaptureError, createSilenceWatch, micErrorCode } from "./capture";
import { ApiError, http } from "./http";
import { getMeetingNow, pushToast, setMeeting, updateMeeting, type LiveHint } from "./ignis";
import { markUsed } from "./live-hint";
import {
  cutLive,
  mergeSpeakers,
  noTranslation,
  onDraft,
  onPartial,
  onSegment,
  onTranslated,
  onTranslationError,
  setState,
  type Direction,
  type LiveTranslation,
} from "./live-translation";
import type { Capabilities } from "./capabilities";
import { createLink, LinkRejected, type Link, type LinkState } from "./socket-link";

type Event =
  | { type: "ready"; elapsedMs?: number; translation?: { on?: boolean; direction?: string }; diarization?: boolean }
  | { type: "segment.partial"; speaker: "me" | "others"; speakerKey?: string | null; utterance?: string; text: string }
  | {
      type: "segment.final";
      segment: { id: string; speaker: "me" | "others"; speakerKey?: string | null; utterance?: string; text: string; startMs: number };
    }
  | { type: "speaker.merged"; from: string; to: string }
  | { type: "translation.state"; on: boolean; direction?: string }
  | { type: "translation.partial"; utterance: string; speakerKey?: string | null; text: string; stableChars?: number }
  | { type: "translation.final"; id: string; segmentId: string; utterance?: string; speakerKey?: string | null; text: string }
  | { type: "hint.started" }
  | {
      type: "hint.result";
      trigger: "auto" | "manual";
      hint: { id: string; trigger: "auto" | "manual"; atMs: number; suggestions: { suggestion: string; gloss_pt: string }[] } | null;
    }
  | { type: "meeting.ended"; status: string }
  | { type: "error"; code: string; reason?: string; utterance?: string; segmentId?: string };

type Capture = { stop: () => void };
let link: Link | null = null;
let mic: Capture | null = null;
let tab: Capture | null = null;
let ctx: AudioContext | null = null;
let onEnded: ((meetingId: string) => void) | null = null;
let onGone: (() => void) | null = null;
let currentId: string | null = null;
let everOpened = false;

const MIC_KEY = "ignis.mic";
/** The microphone the person chose last time ("" = the browser's default). */
export const preferredMic = () => {
  try {
    return localStorage.getItem(MIC_KEY) ?? "";
  } catch {
    return "";
  }
};
export const setPreferredMic = (id: string) => {
  try {
    if (id) localStorage.setItem(MIC_KEY, id);
    else localStorage.removeItem(MIC_KEY);
  } catch {
    /* storage unavailable: the choice lasts until the page closes */
  }
};
/** Microphones the browser lists. Names stay empty until the person has allowed the microphone once. */
export async function listMics(): Promise<{ id: string; label: string }[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === "audioinput" && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label }));
  } catch {
    return [];
  }
}

export type StartOptions = {
  language: "en" | "pt";
  /** What the server can do, if it already answered. */
  capabilities?: Capabilities | null;
  /**
   * The tab/system audio request (the "others" channel), already started by the caller with
   * `grabTabAudio()` inside the click, because browsers only open that picker right after a click.
   */
  tabAudio?: Promise<MediaStream | null>;
  onEnded: (meetingId: string) => void;
  /** The meeting cannot continue (deleted, or no longer live): leave the room. */
  onGone?: () => void;
};

async function openMic(): Promise<MediaStream> {
  const base = { echoCancellation: true, noiseSuppression: true };
  const wanted = preferredMic();
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: wanted ? { ...base, deviceId: { exact: wanted } } : base });
  } catch (err) {
    // The remembered microphone is gone (unplugged): fall back to the default one.
    if (wanted && (err as { name?: string }).name === "OverconstrainedError") {
      setPreferredMic("");
      return openMic();
    }
    throw new CaptureError(micErrorCode(err));
  }
}

/** Creates the meeting (with consent), opens the microphone and the socket. Must run from a click. */
export async function startLiveMeeting(opts: StartOptions): Promise<void> {
  if (link) return;
  onEnded = opts.onEnded;
  onGone = opts.onGone ?? null;
  everOpened = false;

  // Open the microphone first: if it is blocked or missing there is no point creating a meeting.
  let micStream: MediaStream;
  try {
    micStream = await openMic();
  } catch (err) {
    void opts.tabAudio?.then((s) => s?.getTracks().forEach((t) => t.stop()));
    throw err;
  }
  let created: string | null = null;
  try {
    const { meeting } = await http<{ meeting: { id: string } }>("POST", "/meetings", { consent: true, meetingLang: opts.language });
    created = currentId = meeting.id;
    setMeeting({
      id: meeting.id,
      lang: opts.language,
      caps: opts.capabilities ?? null,
      diarization: opts.capabilities?.diarization,
      translation: noTranslation,
      startedAt: Date.now(),
      hints: [],
      finding: false,
      segments: [],
      partial: {},
      phase: "connecting",
      error: null,
    });

    const tabStream = opts.tabAudio ? await opts.tabAudio : null;
    if (opts.tabAudio && !tabStream) updateMeeting((m) => ({ ...m, error: "tab_audio_missing" }));

    ctx = new AudioContext();
    await ctx.resume(); // created after awaits, so the browser may have left it suspended
    ctx.addEventListener("statechange", onContextState);
    try {
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}pcm-worklet.js`);
    } catch {
      throw new CaptureError("audio_failed");
    }

    link = createLink({ url: () => socketUrl(meeting.id), onMessage: onMessage(meeting.id), onState: onLinkState(meeting.id) });
    await link.start();

    mic = pipe(micStream, 0);
    if (tabStream) tab = pipe(tabStream, 1);
    updateMeeting((m) => ({ ...m, phase: "live" }));
  } catch (err) {
    micStream.getTracks().forEach((t) => t.stop());
    teardown();
    setMeeting(null);
    // Nothing was captured: remove the empty meeting so it does not clutter the list.
    if (created) void http("DELETE", `/meetings/${created}`).catch(() => {});
    throw err;
  }
}

/**
 * Where the live socket lives. In production the page is on Vercel, which cannot forward a WebSocket,
 * so VITE_WS_URL points straight at the API (for example wss://ignis-api.onrender.com). Without it the
 * socket goes through this page's own /api, which the Vite dev server forwards.
 */
export function socketBase(env: string | undefined = import.meta.env.VITE_WS_URL, loc: Pick<Location, "protocol" | "host"> = location) {
  const configured = env?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/api`;
}

/**
 * Asks for a fresh one-time ticket and builds the socket address with it. Called before every
 * connection, reconnects included: the session cookie does not reach the API's own host, and a
 * ticket only works once.
 */
export async function socketUrl(meetingId: string, base = socketBase()): Promise<string> {
  let ticket: { token: string };
  try {
    ticket = await http<{ token: string; expiresInS: number }>("POST", `/meetings/${meetingId}/ws-token`);
  } catch (err) {
    // The meeting is gone or no longer live: there is nothing to reconnect to.
    if (err instanceof ApiError && (err.status === 404 || err.status === 409)) throw new LinkRejected(err.code);
    throw err;
  }
  return `${base}/ws/meetings/${meetingId}?token=${encodeURIComponent(ticket.token)}`;
}

function onContextState() {
  if (!ctx) return;
  if (ctx.state === "suspended" || ctx.state === "interrupted") {
    updateMeeting((m) => ({ ...m, error: "audio_suspended" }));
    void ctx.resume().catch(() => {});
  } else updateMeeting((m) => (m.error === "audio_suspended" ? { ...m, error: null } : m));
}

function onLinkState(meetingId: string) {
  return (state: LinkState) => {
    if (state === "open" && everOpened) updateMeeting((m) => (m.phase === "ending" ? m : { ...m, phase: "live", error: null }));
    if (state === "open") everOpened = true;
    if (state === "reconnecting" || state === "lost") patchTranslation((tr) => ({ ...cutLive(tr), pending: null }));
    if (state === "reconnecting") updateMeeting((m) => (m.phase === "ending" ? m : { ...m, phase: "reconnecting" }));
    if (state === "lost") updateMeeting((m) => ({ ...m, phase: m.phase === "ending" ? "ending" : "lost", error: "connection_lost" }));
    if (state === "rejected") {
      // 4404/4409/4410: the meeting is gone or already closed. If we were ending it, that is the end.
      let ending = false;
      updateMeeting((m) => ((ending = m.phase === "ending"), m));
      const ended = onEnded;
      const gone = onGone;
      teardown();
      setMeeting(null);
      if (ending) ended?.(meetingId);
      else {
        pushToast({ key: "liveGone" });
        gone?.();
      }
    }
  };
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

/** The person stopped sharing the tab and wants it back. Must run from a click. */
export async function shareTabAgain() {
  const stream = await grabTabAudio();
  if (!stream || !ctx || !link) return;
  tab?.stop();
  tab = pipe(stream, 1);
  updateMeeting((m) => (m.error === "tab_ended" || m.error === "tab_audio_missing" ? { ...m, error: null } : m));
}

/** The microphone stopped mid-meeting (headset unplugged): open it again without ending the meeting. */
export async function reopenMic() {
  if (!ctx || !link) return;
  try {
    const stream = await openMic();
    mic?.stop();
    mic = pipe(stream, 0);
    updateMeeting((m) => (m.error === "mic_lost" || m.error === "mic_silent" ? { ...m, error: null } : m));
  } catch (err) {
    updateMeeting((m) => ({ ...m, error: err instanceof CaptureError ? err.code : "audio_failed" }));
  }
}

function onMessage(meetingId: string) {
  return (data: string) => {
    try {
      handle(JSON.parse(data) as Event, meetingId);
    } catch {
      /* ignore a frame we do not understand */
    }
  };
}

const patchTranslation = (patch: (tr: LiveTranslation) => LiveTranslation) =>
  updateMeeting((m) => ({ ...m, translation: patch(m.translation) }));

function handle(ev: Event, meetingId: string) {
  switch (ev.type) {
    case "ready":
      // After a reconnect the server says how far into the meeting we are, so the clock stays right.
      if (typeof ev.elapsedMs === "number") updateMeeting((m) => ({ ...m, startedAt: Date.now() - ev.elapsedMs! }));
      // Same for translation: it says whether it is on, so a reconnect never sends translation.start again.
      updateMeeting((m) => ({
        ...m,
        diarization: ev.diarization ?? m.diarization,
        translation: setState({ ...m.translation, unavailable: null }, ev.translation),
      }));
      break;
    case "segment.partial":
      updateMeeting((m) => ({
        ...m,
        partial: { ...m.partial, [ev.speaker]: ev.text },
        partialKey: ev.speaker === "others" ? ev.speakerKey : m.partialKey,
        translation: onPartial(m.translation, ev, Date.now() - m.startedAt),
        meSpokeAt: ev.speaker === "me" ? Date.now() : m.meSpokeAt,
      }));
      break;
    case "segment.final":
      updateMeeting((m) => ({
        ...m,
        segments: [...m.segments, ev.segment],
        partial: { ...m.partial, [ev.segment.speaker]: undefined },
        translation: onSegment(m.translation, ev.segment),
        meSpokeAt: ev.segment.speaker === "me" ? Date.now() : m.meSpokeAt,
      }));
      break;
    case "speaker.merged":
      updateMeeting((m) => ({
        ...m,
        segments: mergeSpeakers(m.segments, ev.from, ev.to),
        partialKey: m.partialKey === ev.from ? ev.to : m.partialKey,
        translation: { ...m.translation, turns: mergeSpeakers(m.translation.turns, ev.from, ev.to) },
      }));
      break;
    case "translation.state":
      patchTranslation((tr) => setState(tr, ev));
      break;
    case "translation.partial":
      updateMeeting((m) => ({ ...m, translation: onDraft(m.translation, ev, Date.now() - m.startedAt) }));
      break;
    case "translation.final":
      patchTranslation((tr) => onTranslated(tr, ev));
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
          shownAt: Date.now(),
        };
        return { ...m, finding: false, hints: [...m.hints, hint] };
      });
      break;
    }
    case "error":
      updateMeeting((m) => {
        const translation = onTranslationError(m.translation, ev);
        return translation ? { ...m, translation } : { ...m, finding: false, error: ev.code };
      });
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

/** Feeds one audio source into the socket on its channel. Frames are dropped while the link is down. */
function pipe(stream: MediaStream, channel: 0 | 1): Capture {
  const audio = ctx!;
  const src = audio.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(audio, "pcm-downsampler");
  const silence = channel === 0 ? createSilenceWatch() : null;
  node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
    if (silence) {
      const quiet = silence.feed(new Int16Array(e.data), Date.now());
      if (quiet === true) updateMeeting((m) => (m.error ? m : { ...m, error: "mic_silent" }));
      if (quiet === false) updateMeeting((m) => (m.error === "mic_silent" ? { ...m, error: null } : m));
    }
    if (!link?.isOpen() || link.buffered() > 1_000_000) return; // drop rather than lag behind
    const frame = new Uint8Array(1 + e.data.byteLength);
    frame[0] = channel;
    frame.set(new Uint8Array(e.data), 1);
    link.send(frame);
  };
  // Some browsers only run a worklet node that reaches the destination. A zero-gain stage makes it
  // reach it without playing anything back.
  const gain = audio.createGain();
  gain.gain.value = 0;
  src.connect(node);
  node.connect(gain).connect(audio.destination);

  let stopped = false;
  const track = stream.getAudioTracks()[0];
  track?.addEventListener("ended", () => {
    if (stopped) return;
    updateMeeting((m) => ({ ...m, error: channel === 0 ? "mic_lost" : "tab_ended" }));
  });
  return {
    stop() {
      stopped = true;
      src.disconnect();
      node.disconnect();
      gain.disconnect();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

function teardown() {
  clearTimeout(answerTimer);
  mic?.stop();
  tab?.stop();
  mic = tab = null;
  ctx?.removeEventListener("statechange", onContextState);
  void ctx?.close();
  ctx = null;
  link?.close();
  link = null;
}

/** A click the server never answers (dropped, or an API without live translation) is undone after this long. */
export const TRANSLATION_ANSWER_MS = 8000;

/** Asks the server to switch live translation on or off. The card changes when the server answers. */
export function toggleTranslation(direction: Direction = "others_to_native") {
  const m = getMeetingNow();
  if (!m || m.phase !== "live" || m.translation.pending) return;
  const { on } = m.translation;
  const sent = link?.send(JSON.stringify(on ? { type: "translation.stop" } : { type: "translation.start", direction }));
  if (!sent) return;
  patchTranslation((tr) => ({ ...tr, pending: on ? "stop" : "start" }));
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => patchTranslation((tr) => ({ ...tr, pending: null })), TRANSLATION_ANSWER_MS);
}
let answerTimer: ReturnType<typeof setTimeout> | undefined;

/** The person asked for a word (manual hint). */
export function askForHint() {
  link?.send(JSON.stringify({ type: "hint.request" }));
}

/** The person used a suggestion (or one of its alternatives): remember it and tell the server once. */
export function acceptHint(hintId: string, word: string) {
  let changed = false;
  updateMeeting((m) => {
    const next = markUsed(m, hintId, word);
    changed = !!next;
    return next ?? m;
  });
  if (changed) link?.send(JSON.stringify({ type: "hint.accept", hintId }));
}

/** Stops listening and asks the server to close the meeting and queue the summary. */
export function endMeeting() {
  mic?.stop(); // stop sending audio now, the server flushes what it has
  tab?.stop();
  mic = tab = null;
  updateMeeting((m) => ({ ...m, phase: "ending" }));
  if (link?.isOpen()) link.send(JSON.stringify({ type: "meeting.end" }));
  else {
    // No connection to say it on: close the meeting over HTTP and leave.
    const id = currentId;
    teardown();
    setMeeting(null);
    if (id) void http("POST", `/meetings/${id}/end`).finally(() => onEnded?.(id));
  }
}
