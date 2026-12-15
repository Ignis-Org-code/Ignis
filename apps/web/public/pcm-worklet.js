// Runs in the audio thread. Turns the microphone stream (any sample rate, float) into 16 kHz
// signed 16-bit mono chunks of ~100 ms and posts them to the page.
//
// The resampling itself is a plain function so tests can run it without a browser (#72):
// worklet scripts load as ES modules, so the export is allowed here.

export const OUT_RATE = 16000;
export const CHUNK_SAMPLES = 1600; // 100 ms at 16 kHz

/**
 * Linear-interpolation downsampler. `push` takes one input block (floats in -1…1) and returns the
 * full chunks it completed, as Int16Array; a partial chunk carries over to the next call.
 */
export function createDownsampler(inRate, outRate = OUT_RATE, chunk = CHUNK_SAMPLES) {
  const ratio = inRate / outRate;
  let pos = 0; // fractional read position into the current input
  let out = new Int16Array(chunk);
  let n = 0;
  return {
    push(ch) {
      const done = [];
      while (pos < ch.length) {
        const i = Math.floor(pos);
        const frac = pos - i;
        const a = ch[i];
        const b = i + 1 < ch.length ? ch[i + 1] : ch[i];
        const v = Math.max(-1, Math.min(1, a + (b - a) * frac));
        out[n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        if (n === chunk) {
          done.push(out);
          out = new Int16Array(chunk);
          n = 0;
        }
        pos += ratio;
      }
      pos -= ch.length;
      return done;
    },
  };
}

// Only inside an AudioWorklet (not when a test imports this file).
if (typeof AudioWorkletProcessor !== "undefined") {
  class PcmDownsampler extends AudioWorkletProcessor {
    constructor() {
      super();
      this.down = createDownsampler(sampleRate);
    }
    process(inputs) {
      const ch = inputs[0] && inputs[0][0];
      if (!ch) return true;
      for (const chunk of this.down.push(ch)) this.port.postMessage(chunk.buffer, [chunk.buffer]);
      return true;
    }
  }
  registerProcessor("pcm-downsampler", PcmDownsampler);
}
