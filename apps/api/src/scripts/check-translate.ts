// Sends the translation fixtures and one long speech to the configured model, and prints what comes back with
// timings (issue #93). A local tool: it calls the paid API (a few dozen short calls), so it never runs in CI.
//
//   npm run check:translate -w @ignis/api
//
// Needs ANTHROPIC_API_KEY. The text is made up, not anybody's speech.
import { FIXTURES, LONG_SPEECH, passes } from "../ai/translate.fixtures.js";
import { createTranslator } from "../ai/translate.js";
import { loadConfig } from "../config.js";
import { createAnthropicLlm } from "../llm/client.js";

const cfg = loadConfig();
if (!cfg.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set");
  process.exit(2);
}
const llm = createAnthropicLlm({ apiKey: cfg.ANTHROPIC_API_KEY, fastModel: cfg.LLM_FAST_MODEL, smartModel: cfg.LLM_SMART_MODEL });
console.log(`model: ${cfg.LLM_FAST_MODEL}`);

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

console.log("\nlong speech, 2.5 words a second, no pause:");
const t0 = Date.now();
let calls = 0;
let rewrites = 0;
let shown = "";
const t = createTranslator({
  llm,
  on: {
    draft: (d) => {
      if (!d.text.startsWith(shown)) rewrites++; // words already on screen changed
      shown = d.text;
      console.log(
        `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${d.text.slice(0, d.stableChars)}|${d.text.slice(d.stableChars)}`,
      );
    },
    timing: () => calls++,
    draftFailed: (x) => console.log(`draft failed: ${x.code}`),
  },
});
const speech = { utterance: "long", speakerKey: null, from: "en" as const, to: "pt" as const };
const words = LONG_SPEECH.split(" ");
for (let i = 1; i <= words.length; i++) {
  t.partial({ ...speech, text: words.slice(0, i).join(" ") });
  await new Promise((r) => setTimeout(r, 400));
}
t.confirm("long");
console.log(`final: ${await t.final({ ...speech, text: LONG_SPEECH })}`);
console.log(`${words.length} words, ${calls} finished calls, ${rewrites} times words on screen changed`);
console.log(failed ? `${failed} fixture(s) failed` : "all fixtures passed");
process.exit(failed ? 1 : 0);
