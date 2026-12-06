// Speech-to-text provider boundary. The live gateway only knows this interface, so the vendor
// (D-03) can change without touching it, and tests run against the fake.

export type SttLang = "en" | "pt";

export type SttHandlers = {
  /** Interim text for the utterance in progress. Replaces the previous partial. */
  onPartial: (text: string) => void;
  /** The utterance is done; the text will not change. */
  onFinal: (text: string) => void;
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
  open: (opts: { lang: SttLang }, handlers: SttHandlers) => Promise<SttStream>;
};

/** 16 kHz * 2 bytes. */
export const PCM_BYTES_PER_MS = 32;
