import WebSocket from "ws";
import type { SttProvider } from "./types.js";

// ElevenLabs Scribe v2 Realtime: https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
// One WebSocket per audio channel. Audio goes up as base64 JSON; with commit_strategy=vad the
// service decides where each utterance ends and answers with partial_transcript / committed_transcript.

const URL_BASE = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const SAMPLE_RATE = 16000;

export function createElevenLabsStt(opts: { apiKey: string; baseUrl?: string; silenceSecs?: number }): SttProvider {
  return {
    name: "elevenlabs",
    open({ lang }, h) {
      const params = new URLSearchParams({
        model_id: "scribe_v2_realtime",
        audio_format: `pcm_${SAMPLE_RATE}`,
        language_code: lang,
        commit_strategy: "vad",
        vad_silence_threshold_secs: String(opts.silenceSecs ?? 0.8),
      });
      const ws = new WebSocket(`${opts.baseUrl ?? URL_BASE}?${params}`, { headers: { "xi-api-key": opts.apiKey } });
      let closed = false;
      let failed = false;
      const pending: string[] = [];
      let ready = false;

      const fail = (reason: string) => {
        if (failed || closed) return;
        failed = true;
        h.onError(reason);
        ws.terminate();
      };

      ws.on("message", (raw) => {
        let msg: { message_type?: string; text?: string; error?: string };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        switch (msg.message_type) {
          case "partial_transcript":
            if (msg.text?.trim()) h.onPartial(msg.text.trim());
            break;
          case "committed_transcript":
            if (msg.text?.trim()) h.onFinal(msg.text.trim());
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
                // Commit what is pending, give the final a moment to arrive, then hang up.
                ws.send(chunk(Buffer.alloc(0), true));
                setTimeout(() => ws.close(), 1200).unref();
              } else ws.terminate();
            },
          });
        });
        ws.once("error", () => reject(new Error("stt_connect_failed")));
      });
    },
  };
}
