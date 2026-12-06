import { z } from "zod";
import type { Llm } from "../llm/client.js";

// Hint service (RF-03, E3-2): from the last ~60 s of conversation and the sentence in progress,
// guess the word the person is reaching for. Fast model, JSON validated, never throws on empty.

export const hintSuggestion = z.object({
  suggestion: z.string().trim().min(1).max(80),
  gloss_pt: z.string().trim().min(1).max(80),
  confidence: z.number().min(0).max(1),
});
const hintOutput = z.object({ suggestions: z.array(hintSuggestion) });
export type HintSuggestionOut = z.infer<typeof hintSuggestion>;

const jsonSchema = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: { suggestion: { type: "string" }, gloss_pt: { type: "string" }, confidence: { type: "number" } },
        required: ["suggestion", "gloss_pt", "confidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["suggestions"],
  additionalProperties: false,
};

export type ContextLine = { speaker: "me" | "others"; text: string };

/** The text the model sees, also stored with the hint. Transcript content: never log it. */
export function buildHintContext(lines: ContextLine[], partial: string): string {
  const ctx = lines.map((l) => `${l.speaker === "me" ? "Eu" : "Outros"}: ${l.text}`).join("\n");
  return `<contexto>\n${ctx}\n</contexto>\n<frase_em_andamento>\n${partial}\n</frase_em_andamento>`;
}

export async function requestHint(
  llm: Llm,
  args: { lines: ContextLine[]; partial: string; lang: "en" | "pt" },
): Promise<{ suggestions: HintSuggestionOut[]; context: string }> {
  const context = buildHintContext(args.lines, args.partial);
  const out = await llm.json({
    tier: "fast",
    prompt: "hint.v1",
    vars: { language: args.lang === "en" ? "inglês" : "português" },
    input: context,
    jsonSchema,
    schema: hintOutput,
    maxTokens: 400,
    effort: "low",
  });
  const suggestions = out.suggestions
    .slice()
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
  return { suggestions, context };
}
