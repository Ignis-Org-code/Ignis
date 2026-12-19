import WebSocket from "ws";
import type { SttProvider, SttSpeakerId } from "./types.js";

// ElevenLabs Scribe Realtime: https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
// One WebSocket per audio channel. Audio goes up as base64 JSON; with commit_strategy=vad the
// service decides where each utterance ends and answers with partial_transcript / committed_transcript.
//
// Diarization (telling voices apart) exists only on `scribe_v3_live`. With `diarize=true`:
//   partial_transcript    carries `words[].speaker_id`, a draft that can be null or change
//   committed_transcript  has the text and a `segment_index`, no speakers
//   diarized_transcript   follows each commit (same `segment_index`) with `words[].speaker_id`, final
//   speakers_merged       two labels turned out to be one voice
// We hold each commit until its diarized_transcript arrives, so a final always leaves with its voice.

const URL_BASE = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const SAMPLE_RATE = 16000;
/** How long a commit waits for its diarized_transcript before leaving with the last draft voice. */
const DIARIZED_WAIT_MS = 1000;

export type ElevenLabsModel = "scribe_v2_realtime" | "scribe_v3_live";

type Word = { text?: string; type?: string; speaker_id?: string | null };

/** The voice named by the newest word that has one: the draft shown while the person is still talking. */
export function draftSpeaker(words: Word[] | undefined): SttSpeakerId | null {
  for (let i = (words?.length ?? 0) - 1; i >= 0; i--) {
    const w = words![i]!;
    if (w.type !== "spacing" && w.speaker_id) return w.speaker_id;
  }
  return null;
}

/** Cuts a diarized utterance into runs of the same voice. Spaces and unlabeled words stay with the run they sit in. */
export function speakerRuns(words: Word[]): { text: string; speakerId: SttSpeakerId | null }[] {
  const runs: { text: string; speakerId: SttSpeakerId | null }[] = [];
  for (const w of words) {
    const text = w.text ?? "";
    const id = w.type === "spacing" ? null : (w.speaker_id ?? null);
    const last = runs.at(-1);
    if (!last || (id && last.speakerId && id !== last.speakerId)) runs.push({ text, speakerId: id });
    else {
      last.text += text;
      last.speakerId ??= id;
    }
  }
  return runs.map((r) => ({ ...r, text: r.text.trim() })).filter((r) => r.text);
}

export function createElevenLabsStt(opts: {
  apiKey: string;
  model?: ElevenLabsModel;
  baseUrl?: string;
  silenceSecs?: number;
  /** Test hook for DIARIZED_WAIT_MS. */
  diarizedWaitMs?: number;
}): SttProvider {
  const model = opts.model ?? "scribe_v2_realtime";
  return {
    name: "elevenlabs",
    open({ lang, diarize = false }, h) {
      if (diarize && model !== "scribe_v3_live") return Promise.reject(new Error("diarization_needs_scribe_v3_live"));
      const params = new URLSearchParams({
        model_id: model,
        audio_format: `pcm_${SAMPLE_RATE}`,
        language_code: lang,
        commit_strategy: "vad",
        vad_silence_threshold_secs: String(opts.silenceSecs ?? 0.8),
      });
      if (diarize) params.set("diarize", "true");
      const ws = new WebSocket(`${opts.baseUrl ?? URL_BASE}?${params}`, { headers: { "xi-api-key": opts.apiKey } });
      let closed = false;
      let failed = false;
      const pending: string[] = [];
      let ready = false;

      // Commits waiting for their diarized_transcript, by segment_index.
      const held = new Map<number, { text: string; timer: ReturnType<typeof setTimeout> }>();
      let lastDraft: SttSpeakerId | null = null;
      const release = (index: number, runs?: { text: string; speakerId: SttSpeakerId | null }[]) => {
        const entry = held.get(index);
        if (!entry) return; // already released (late diarized_transcript after the fallback)
        clearTimeout(entry.timer);
        held.delete(index);
        for (const r of runs?.length ? runs : [{ text: entry.text, speakerId: lastDraft }]) h.onFinal(r.text, r.speakerId);
      };
      const releaseAll = () => [...held.keys()].forEach((i) => release(i));

      const fail = (reason: string) => {
        if (failed || closed) return;
        failed = true;
        releaseAll();
        h.onError(reason);
        ws.terminate();
      };

      ws.on("message", (raw) => {
        let msg: {
          message_type?: string;
          text?: string;
          error?: string;
          segment_index?: number;
          words?: Word[];
          from_speaker_id?: string;
          to_speaker_id?: string;
        };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        switch (msg.message_type) {
          case "partial_transcript":
            if (msg.text?.trim()) {
              if (diarize) lastDraft = draftSpeaker(msg.words) ?? lastDraft;
              h.onPartial(msg.text.trim(), diarize ? draftSpeaker(msg.words) : undefined);
            }
            break;
          case "committed_transcript": {
            const text = msg.text?.trim();
            if (!text) break;
            if (diarize && typeof msg.segment_index === "number") {
              const index = msg.segment_index;
              held.set(index, { text, timer: setTimeout(() => release(index), opts.diarizedWaitMs ?? DIARIZED_WAIT_MS) });
            } else h.onFinal(text);
            break;
          }
          case "diarized_transcript":
            if (typeof msg.segment_index === "number") release(msg.segment_index, speakerRuns(msg.words ?? []));
            break;
          case "speakers_merged":
            if (msg.from_speaker_id && msg.to_speaker_id) h.onSpeakersMerged?.(msg.from_speaker_id, msg.to_speaker_id);
            break;
          case "session_started":
            break;
          case "session_time_limit_exceeded":
            // Not a failure of ours: the service caps session length. The gateway reopens quietly.
            fail("session_time_limit_exceeded");
            break;
          default:
            // Error types are named (auth_error, quota_exceeded, rate_limited, ...). Report the type only:
            // the vendor's message is not guaranteed to be free of request content.
            if (
              msg.message_type &&
              msg.message_type !== "warning" &&
              (msg.error || msg.message_type.endsWith("_error") || msg.message_type === "error")
            ) {
              fail(msg.message_type);
            }
        }
      });
      ws.on("error", () => fail("connection_error"));
      ws.on("close", () => {
        releaseAll(); // never lose a confirmed sentence because the socket went first
        if (!closed && !failed) fail("connection_closed");
      });

      const chunk = (pcm: Buffer, commit: boolean) =>
        JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: pcm.toString("base64"), commit, sample_rate: SAMPLE_RATE });

      return new Promise((resolve, reject) => {
        ws.once("open", () => {
          ready = true;
          for (const m of pending) ws.send(m);
          pending.length = 0;
          resolve({
            send(pcm) {
              if (closed || failed) return;
              const m = chunk(pcm, false);
              if (ready && ws.readyState === WebSocket.OPEN) ws.send(m);
              else pending.push(m);
            },
            close() {
              if (closed) return;
              closed = true;
              if (ws.readyState === WebSocket.OPEN) {
                // Commit what is pending, give the final (and its voices) a moment to arrive, then hang up.
                ws.send(chunk(Buffer.alloc(0), true));
                setTimeout(() => ws.close(), 1200).unref();
              } else {
                releaseAll();
                ws.terminate();
              }
            },
          });
        });
        ws.once("error", () => reject(new Error("stt_connect_failed")));
      });
    },
  };
}
