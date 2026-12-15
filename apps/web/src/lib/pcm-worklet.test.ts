import { describe, expect, it } from "vitest";

// The worklet lives in public/ (served as is), so it is loaded by path rather than imported by name.
type Downsampler = { push(ch: Float32Array): Int16Array[] };
const worklet = (await import(/* @vite-ignore */ new URL("../../public/pcm-worklet.js", import.meta.url).href)) as {
  createDownsampler: (inRate: number, outRate?: number, chunk?: number) => Downsampler;
  OUT_RATE: number;
  CHUNK_SAMPLES: number;
};
const { createDownsampler, CHUNK_SAMPLES, OUT_RATE } = worklet;

const block = (n: number, value: number | ((i: number) => number)) =>
  Float32Array.from({ length: n }, (_, i) => (typeof value === "number" ? value : value(i)));

describe("PCM worklet resampling (#72)", () => {
  it("makes 100 ms chunks at 16 kHz", () => {
    expect(OUT_RATE).toBe(16000);
    expect(CHUNK_SAMPLES).toBe(1600);
  });

  it("turns 48 kHz into 16 kHz: 300 ms in gives three full chunks", () => {
    const d = createDownsampler(48000);
    // 300 ms at 48 kHz in 128-sample blocks (the worklet's block size), rounded up to whole blocks.
    const chunks = Array.from({ length: Math.ceil((48000 * 0.3) / 128) }, () => d.push(block(128, 0.5))).flat();
    expect(chunks).toHaveLength(3);
    expect(chunks.every((c) => c.length === 1600)).toBe(true);
  });

  it("keeps a partial chunk for the next block instead of sending it", () => {
    const d = createDownsampler(48000);
    expect(d.push(block(4797, 0))).toHaveLength(0); // 1599 samples out
    expect(d.push(block(3, 0))).toHaveLength(1); // the 1600th completes it
  });

  it("clips to the 16-bit limits", () => {
    const [c] = createDownsampler(16000, 16000, 4).push(Float32Array.from([2, -2, 1, -1]));
    expect(Array.from(c!)).toEqual([32767, -32768, 32767, -32768]);
  });

  it("picks every third sample of a 48 kHz ramp", () => {
    const [c] = createDownsampler(48000, 16000, 4).push(block(12, (i) => i / 100));
    [0, 0.03, 0.06, 0.09].forEach((v, i) => expect(Math.abs(c![i]! - v * 0x7fff)).toBeLessThanOrEqual(1));
  });
});
