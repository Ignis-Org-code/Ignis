import { PCM_BYTES_PER_MS, type SttProvider } from "./types.js";

const SCRIPT = {
  en: [
    "Thanks for joining everyone, let's start with the project update.",
    "I think we need to postpone the review to next Monday.",
    "Can you send me the final deck by Friday?",
  ],
  pt: ["Obrigado por entrar, vamos começar pela atualização do projeto.", "Acho que precisamos adiar a revisão para segunda."],
};

/**
 * Replays a fixed transcript, one word per `msPerWord` of audio received, then finalizes the sentence.
 * Used in tests and demo mode; it never hears the audio, only counts it.
 * With `diarize`, sentences alternate between two voices (speaker_0, speaker_1), and the voice is
 * unknown (null) on the first word of each sentence, like the real service.
 */
export function createFakeStt(opts: { msPerWord?: number } = {}): SttProvider {
  const msPerWord = opts.msPerWord ?? 250;
  return {
    name: "fake",
    async open({ lang, diarize = false }, h) {
      const sentences = SCRIPT[lang].map((s) => s.split(" "));
      let sentence = 0;
      let word = 0;
      let bytes = 0;
      let closed = false;

      const voice = () => (diarize ? `speaker_${sentence % 2}` : undefined);

      const finish = () => {
        const words = sentences[sentence % sentences.length]!;
        if (word > 0) h.onFinal(words.slice(0, word).join(" "), voice());
        sentence++;
        word = 0;
      };

      return {
        send(pcm) {
          if (closed) return;
          bytes += pcm.length;
          while (bytes >= msPerWord * PCM_BYTES_PER_MS) {
            bytes -= msPerWord * PCM_BYTES_PER_MS;
            const words = sentences[sentence % sentences.length]!;
            word++;
            if (word >= words.length) finish();
            else h.onPartial(words.slice(0, word).join(" "), diarize && word === 1 ? null : voice());
          }
        },
        close() {
          if (closed) return;
          closed = true;
          finish();
        },
      };
    },
  };
}
