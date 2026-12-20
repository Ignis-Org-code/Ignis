// Sends the translation fixtures and some long speech to the configured model, and prints what comes back with
// timings, tokens and cost (issues #93 and #95). A local tool: it calls the paid API, so it never runs in CI.
//
//   npm run check:translate -w @ignis/api                             fixtures + one long speech
//   npm run check:translate -w @ignis/api -- --minutes 10 --lang pt   the same, talking for 10 minutes in pt
//
// Needs ANTHROPIC_API_KEY (LLM_PROVIDER=fake only tries out this script: the fixtures fail). The text is made
// up, not anybody's speech. The speech service's own time is not in here: for the whole path, read the
// "translation usage" line the API logs when a real meeting ends.
import { FIXTURES, LONG_SPEECH, passes } from "../ai/translate.fixtures.js";
import { createTranslator, type Lang } from "../ai/translate.js";
import { loadConfig } from "../config.js";
import { createMeter } from "../live/meter.js";
import { createAnthropicLlm } from "../llm/client.js";
import { createDevLlm } from "../llm/dev.js";

/** US$ per million tokens, list price (prompts up to 100k tokens). Other models: no estimate. */
const PRICES: Record<string, { input: number; output: number }> = { "claude-haiku-5-5": { input: 0.1, output: 0.5 } };

const args = process.argv.slice(2);
const value = (name: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const minutes = Number(value("minutes") ?? 0);
const from = (value("lang") ?? "en") as Lang;
if (!(minutes >= 0) || !(from in LONG_SPEECH)) {
  console.error("usage: check-translate [--minutes N] [--lang en|pt]");
  process.exit(2);
}
const cfg = loadConfig();
const fake = cfg.LLM_PROVIDER === "fake";
if (!fake && !cfg.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set");
  process.exit(2);
}
const model = fake ? "fake" : cfg.LLM_FAST_MODEL;
const llm = fake
  ? createDevLlm()
  : createAnthropicLlm({ apiKey: cfg.ANTHROPIC_API_KEY!, fastModel: model, smartModel: cfg.LLM_SMART_MODEL });
console.log(`model: ${model}`);

let failed = 0;
for (const f of FIXTURES) {
  let ms = "";
  // A translator each, so that one fixture is not context for the next.
  const t = createTranslator({ llm, on: { draft: () => {}, timing: (x) => (ms = `${x.firstMs} / ${x.ms} ms`) } });
  const answer = await t
    .final({ utterance: "f", speakerKey: null, from: f.from, to: f.to, text: f.text })
    .catch((e: { code?: string }) => `(error: ${e.code})`);
  const ok = answer !== null && passes(f, answer);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${f.name}  [${ms}]\n       ${f.text}\n       ${answer}`);
}

console.log(`\nlong speech in ${from}, 2.5 words a second, no pause${minutes ? `, for ${minutes} min` : ""}:`);
const meter = createMeter();
let rewrites = 0;
let shown = "";
const t0 = Date.now();
const t = createTranslator({
  llm,
  meter: { ...meter, mayDraft: () => true }, // counts, but holds nothing back
  on: {
    draft: (d) => {
      if (!d.text.startsWith(shown)) rewrites++; // words already on screen changed
      shown = d.text;
      if (minutes) return; // every draft of a long run would bury the numbers
      const at = ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
      console.log(`${at}s  ${d.text.slice(0, d.stableChars)}|${d.text.slice(d.stableChars)}`);
    },
    timing: (x) => x.kind === "draft" && meter.draftLatency(x.waitedMs + x.firstMs),
    lineReady: (x) => meter.lineLatency(x.ms),
    draftFailed: (x) => console.log(`draft failed: ${x.code}`),
  },
});
const words = LONG_SPEECH[from].split(" ");
const to: Lang = from === "en" ? "pt" : "en";
meter.run();
let round = 0;
do {
  const speech = { utterance: `long${round++}`, speakerKey: null, from, to };
  shown = "";
  for (let i = 1; i <= words.length; i++) {
    t.partial({ ...speech, text: words.slice(0, i).join(" ") });
    await new Promise((r) => setTimeout(r, 400));
  }
  t.confirm(speech.utterance);
  const final = await t.final({ ...speech, text: LONG_SPEECH[from] }).catch((e: { code?: string }) => `(error: ${e.code})`);
  console.log(`final: ${final}`);
} while (Date.now() - t0 < minutes * 60_000);
meter.pause();
await meter.idle();

const r = meter.report();
console.log(`\n${r.calls} calls (${Math.round(r.calls / (r.seconds / 60))} a minute), ${rewrites} times words on screen changed`);
console.log(`words heard -> first character: p50 ${r.firstCharP50} ms, p95 ${r.firstCharP95} ms (goal: p95 up to 1500)`);
console.log(`line confirmed -> translated:   p50 ${r.lineP50} ms, p95 ${r.lineP95} ms`);
console.log(`tokens: ${r.inputTokens} in, ${r.outputTokens} out (cancelled calls do not report all their output)`);
const price = PRICES[model];
if (price) {
  const cost = (r.inputTokens * price.input + r.outputTokens * price.output) / 1e6;
  const perHour = (cost * 3600) / r.seconds;
  console.log(`cost: US$ ${cost.toFixed(4)}, about US$ ${perHour.toFixed(2)} for an hour of one person talking without a pause`);
}
console.log(failed ? `${failed} fixture(s) failed` : "all fixtures passed");
process.exit(failed ? 1 : 0);
