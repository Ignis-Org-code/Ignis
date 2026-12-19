// Speech-to-text provider boundary. The live gateway only knows this interface, so the vendor
// (D-03) can change without touching it, and tests run against the fake.

export type SttLang = "en" | "pt";

/** A voice the provider told apart inside one channel ("speaker_0", "speaker_1"...). Only set when diarizing. */
export type SttSpeakerId = string;

export type SttHandlers = {
  /**
   * Interim text for the utterance in progress. Replaces the previous partial.
   * `speakerId` is the provider's draft guess: null while unknown, and it can change. Undefined when not diarizing.
   */
  onPartial: (text: string, speakerId?: SttSpeakerId | null) => void;
  /**
   * The utterance is done; the text will not change. When diarizing, called once per run of the same
   * voice, so one confirmed utterance with two voices arrives as two calls. `speakerId` is null when
   * the provider could not tell.
   */
  onFinal: (text: string, speakerId?: SttSpeakerId | null) => void;
  /** Diarizing only: the provider decided two labels were the same voice. Earlier labels should be rewritten. */
  onSpeakersMerged?: (from: SttSpeakerId, to: SttSpeakerId) => void;
  /** Provider or connection failure. The stream is unusable afterwards. */
  onError: (reason: string) => void;
};

export type SttStream = {
  /** Raw PCM: signed 16-bit little-endian, mono, 16 kHz. */
  send: (pcm: Buffer) => void;
  /** Flushes what is pending as a final and closes. Safe to call twice. */
  close: () => void;
};

export type SttProvider = {
  name: string;
  /** `diarize`: tell the voices on this channel apart. Only the provider's newest model can; asking an older one is an error. */
  open: (opts: { lang: SttLang; diarize?: boolean }, handlers: SttHandlers) => Promise<SttStream>;
};

/** 16 kHz * 2 bytes. */
export const PCM_BYTES_PER_MS = 32;
