// Plays WAV files through the real ElevenLabs provider and prints what comes back, with timings.
// A local tool to compare models and check voice separation (issue #90). It prints transcript text
// to YOUR terminal, so run it only on audio you may share with the provider, and never in CI.
//
//   npm run check:stt -w @ignis/api -- --model scribe_v3_live --diarize --lang en a.wav b.wav c.wav
//
// Files must be 16 kHz, mono, signed 16-bit PCM WAV (macOS: afconvert -f WAVE -d LEI16@16000 -c 1 in.aiff out.wav).
// Several files are played one after another with a 1.2 s pause between them.
import { readFileSync } from "node:fs";
import { loadConfig } from "../config.js";
import { createElevenLabsStt, type ElevenLabsModel } from "../stt/elevenlabs.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => args[args.indexOf(`--${name}`) + 1];
const files = args.filter((a, i) => a.endsWith(".wav") && args[i - 1] !== "--lang" && args[i - 1] !== "--model");

const model = (value("model") ?? "scribe_v3_live") as ElevenLabsModel;
const lang = (value("lang") ?? "en") as "en" | "pt";
const diarize = flag("diarize");
if (!files.length) {
  console.error("usage: check-stt [--model scribe_v2_realtime|scribe_v3_live] [--lang en|pt] [--diarize] file.wav [file.wav...]");
  process.exit(2);
}

const cfg = loadConfig();
if (!cfg.STT_API_KEY) {
  console.error("STT_API_KEY is not set");
  process.exit(2);
}

const pcmOf = (path: string) => {
  const wav = readFileSync(path);
  const at = wav.indexOf("data");
  if (at < 0) throw new Error(`${path}: not a WAV file`);
  return wav.subarray(at + 8);
};
const gap = Buffer.alloc(32_000 * 1.2);
const audio = Buffer.concat(files.flatMap((f, i) => (i ? [gap, pcmOf(f)] : [pcmOf(f)])));
const audioSeconds = audio.length / 32_000;

const t0 = Date.now();
const at = () => `+${String(Date.now() - t0).padStart(5)}ms`;
let firstPartial = 0;
let lastFinal = 0;
const voices = new Set<string>();
const stt = createElevenLabsStt({ apiKey: cfg.STT_API_KEY, model });

console.log(`model=${model} lang=${lang} diarize=${diarize} audio=${audioSeconds.toFixed(1)}s files=${files.length}`);
const stream = await stt.open(
  { lang, diarize },
  {
    onPartial(text, speaker) {
      firstPartial ||= Date.now() - t0;
      if (speaker) voices.add(speaker);
      if (process.env.PARTIALS) console.log(`${at()} partial [${speaker ?? "-"}] ${text}`);
    },
    onFinal(text, speaker) {
      lastFinal = Date.now() - t0;
      if (speaker) voices.add(speaker);
      console.log(`${at()} FINAL   [${speaker ?? "-"}] ${text}`);
    },
    onSpeakersMerged: (from, to) => console.log(`${at()} merged ${from} -> ${to}`),
    onError: (reason) => console.log(`${at()} ERROR ${reason}`),
  },
);

for (let i = 0; i < audio.length; i += 3200) {
  stream.send(audio.subarray(i, i + 3200));
  await new Promise((r) => setTimeout(r, 100)); // real time
}
for (let i = 0; i < 20; i++) {
  stream.send(Buffer.alloc(3200)); // trailing silence so the VAD commits the last sentence
  await new Promise((r) => setTimeout(r, 100));
}
stream.close();
await new Promise((r) => setTimeout(r, 2500));

console.log(
  `\nfirst partial ${firstPartial}ms after the audio started · last final ${lastFinal}ms (audio is ${(audioSeconds * 1000).toFixed(0)}ms long) · voices: ${[...voices].sort().join(", ") || "none"}`,
);
process.exit(0);
