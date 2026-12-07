import { z } from "zod";
import type { Llm } from "../llm/client.js";

// Hint service (RF-03, E3-2): from the last ~60 s of conversation and the sentence in progress,
// guess the word the person is reaching for. Fast model, JSON validated, never throws on empty.

const modelSuggestion = z.object({
  suggestion: z.string().trim().min(1).max(80),
  gloss: z.string().trim().min(1).max(80),
  confidence: z.number().min(0).max(1),
});
const hintOutput = z.object({ suggestions: z.array(modelSuggestion) });
/** What leaves the API. `gloss_pt` is a compatibility copy of `gloss` until the web app migrates. */
export type HintSuggestionOut = z.infer<typeof modelSuggestion> & { gloss_pt: string };

const jsonSchema = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: { suggestion: { type: "string" }, gloss: { type: "string" }, confidence: { type: "number" } },
        required: ["suggestion", "gloss", "confidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["suggestions"],
  additionalProperties: false,
};

/** Hints are only useful while the person is still stuck (RF-03 targets p95 <= 1.5 s). */
export const HINT_TIMEOUT_MS = 8000;

export const languageName = (l: "en" | "pt") => (l === "en" ? "inglês" : "português");

export type ContextLine = { speaker: "me" | "others"; text: string };

/** The text the model sees, also stored with the hint. Transcript content: never log it. */
export function buildHintContext(lines: ContextLine[], partial: string): string {
  const ctx = lines.map((l) => `${l.speaker === "me" ? "Eu" : "Outros"}: ${l.text}`).join("\n");
  return `<contexto>\n${ctx}\n</contexto>\n<frase_em_andamento>\n${partial}\n</frase_em_andamento>`;
}

export async function requestHint(
  llm: Llm,
  args: { lines: ContextLine[]; partial: string; lang: "en" | "pt"; nativeLang?: "en" | "pt" },
): Promise<{ suggestions: HintSuggestionOut[]; context: string }> {
  const context = buildHintContext(args.lines, args.partial);
  const call = () =>
    llm.json({
      tier: "fast",
      prompt: "hint.v1",
      vars: { language: languageName(args.lang), native: languageName(args.nativeLang ?? "pt") },
      input: context,
      jsonSchema,
      schema: hintOutput,
      maxTokens: 400,
      effort: "low",
      timeoutMs: HINT_TIMEOUT_MS,
      maxRetries: 0,
    });
  // Malformed JSON gets one more try, then the hint is dropped (no suggestion beats a wrong one).
  // Timeouts and provider errors are not retried: by then the moment has passed.
  let out: z.infer<typeof hintOutput> = { suggestions: [] };
  try {
    out = await call();
  } catch (err) {
    if ((err as { code?: string }).code !== "invalid_output") throw err;
    try {
      out = await call();
    } catch (err2) {
      if ((err2 as { code?: string }).code !== "invalid_output") throw err2;
    }
  }
  const suggestions = out.suggestions
    .slice()
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3)
    .map((s) => ({ ...s, gloss_pt: s.gloss }));
  return { suggestions, context };
}
