import type { T } from "./i18n";

type Tr = T;

/** What the person reads when a live-meeting problem has this code. */
export const liveErrorText = (t: Tr, code: string) =>
  code === "tab_audio_missing"
    ? t.liveTabAudioMissing
    : code === "tab_ended"
      ? t.tabEnded
      : code === "mic_lost"
        ? t.captureMicLost
        : code === "mic_silent"
          ? t.captureMicSilent
          : code === "audio_suspended"
            ? t.audioSuspended
            : code === "audio_failed"
              ? t.audioFailed
              : code === "connection_lost"
                ? t.liveLost
                : code === "hints_unavailable"
                  ? t.liveHintsUnavailable
                  : code.startsWith("stt_")
                    ? t.liveSttFailed
                    : t.liveGenericError;
