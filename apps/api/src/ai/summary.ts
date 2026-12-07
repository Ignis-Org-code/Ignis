import { z } from "zod";
import type { Llm } from "../llm/client.js";
import { languageName } from "./hints.js";

// Post-meeting analysis (RF-05, RF-06). Smart model. Two independent calls so one bad answer
// does not lose the other, and so the improvements only ever see the "me" channel.

const summarySchema = z.object({
  executive: z.string().trim().min(1),
  topics: z.array(z.string().trim().min(1)).max(15),
  decisions: z.array(z.string().trim().min(1)).max(15),
  nextSteps: z.array(z.string().trim().min(1)).max(15),
});
export type SummaryOut = z.infer<typeof summarySchema>;

const DIMENSIONS = ["grammar", "fillers", "hesitations", "vocabulary", "strength"] as const;
const improvementsSchema = z
  .object({
    improvements: z.array(
      z.object({
        dimension: z.enum(DIMENSIONS),
        category: z.string().trim().min(1).max(60).optional(),
        whatYouSaid: z.string().trim().min(1),
        betterVersion: z.string().trim().min(1).optional(),
        explanation: z.string().trim().min(1),
        priority: z.number().int().min(1).max(5),
      }),
    ),
  })
  .refine((v) => v.improvements.length >= 3 && v.improvements.length <= 5, { message: "need 3 to 5 items" })
  .refine((v) => v.improvements.some((i) => i.dimension === "strength"), { message: "need a strength item" });
export type ImprovementOut = z.infer<typeof improvementsSchema>["improvements"][number];

const str = { type: "string" };
const strList = { type: "array", items: str };
const summaryJson = {
  type: "object",
  properties: { executive: str, topics: strList, decisions: strList, nextSteps: strList },
  required: ["executive", "topics", "decisions", "nextSteps"],
  additionalProperties: false,
};
const improvementsJson = {
  type: "object",
  properties: {
    improvements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          dimension: { type: "string", enum: [...DIMENSIONS] },
          category: str,
          whatYouSaid: str,
          betterVersion: str,
          explanation: str,
          priority: { type: "integer" },
        },
        required: ["dimension", "whatYouSaid", "explanation", "priority"],
        additionalProperties: false,
      },
    },
  },
  required: ["improvements"],
  additionalProperties: false,
};

export type TranscriptLine = { speaker: "me" | "others"; text: string };

export function summarize(llm: Llm, lines: TranscriptLine[], lang: "en" | "pt", nativeLang: "en" | "pt" = "pt"): Promise<SummaryOut> {
  return llm.json({
    tier: "smart",
    prompt: "summary.v1",
    vars: { language: languageName(lang), native: languageName(nativeLang) },
    input: lines.map((l) => `${l.speaker === "me" ? "Eu" : "Outros"}: ${l.text}`).join("\n"),
    jsonSchema: summaryJson,
    schema: summarySchema,
    maxTokens: 3000,
    effort: "medium",
  });
}

/** Only the user's own lines go in. Retries once if the model breaks the 3-5 / strength rules. */
export async function analyzeSpeech(
  llm: Llm,
  lines: TranscriptLine[],
  lang: "en" | "pt",
  nativeLang: "en" | "pt" = "pt",
): Promise<ImprovementOut[]> {
  const mine = lines.filter((l) => l.speaker === "me");
  if (mine.length === 0) return [];
  const call = () =>
    llm.json({
      tier: "smart",
      prompt: "improvements.v1",
      vars: { language: languageName(lang), native: languageName(nativeLang) },
      input: mine.map((l) => l.text).join("\n"),
      jsonSchema: improvementsJson,
      schema: improvementsSchema,
      maxTokens: 3000,
      effort: "medium",
    });
  try {
    return (await call()).improvements;
  } catch (err) {
    if ((err as { code?: string }).code !== "invalid_output") throw err;
    return (await call()).improvements;
  }
}
