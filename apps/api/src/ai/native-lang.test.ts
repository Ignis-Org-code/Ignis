import { describe, expect, it } from "vitest";
import { createFakeLlm } from "../llm/fake.js";
import { loadPrompt } from "../llm/client.js";
import { requestHint } from "./hints.js";
import { analyzeSpeech, summarize } from "./summary.js";

const summaryOut = { executive: "x", topics: [], decisions: [], nextSteps: [] };
const improvementsOut = {
  improvements: [
    { dimension: "strength", whatYouSaid: "a", explanation: "b", priority: 1 },
    { dimension: "grammar", category: "verb_tense", whatYouSaid: "c", betterVersion: "d", explanation: "e", priority: 2 },
    { dimension: "vocabulary", category: "word_choice", whatYouSaid: "f", betterVersion: "g", explanation: "h", priority: 3 },
  ],
};
const lines = [{ speaker: "me" as const, text: "hello" }];

describe("native language in prompts (#55)", () => {
  it("hint: asks for the gloss in the native language and returns gloss + gloss_pt", async () => {
    const { llm, calls } = createFakeLlm({
      "hint.v1": () => ({ suggestions: [{ suggestion: "postpone", gloss: "delay", confidence: 0.9 }] }),
    });
    const out = await requestHint(llm, { lines: [], partial: "we need to", lang: "pt", nativeLang: "en" });
    expect(calls[0]!.vars).toEqual({ language: "português", native: "inglês" });
    expect(out.suggestions[0]).toEqual({ suggestion: "postpone", gloss: "delay", gloss_pt: "delay", confidence: 0.9 });
  });

  it("hint: native language defaults to Portuguese", async () => {
    const { llm, calls } = createFakeLlm({ "hint.v1": () => ({ suggestions: [] }) });
    await requestHint(llm, { lines: [], partial: "x", lang: "en" });
    expect(calls[0]!.vars).toEqual({ language: "inglês", native: "português" });
  });

  it("summary and improvements receive the native language", async () => {
    const { llm, calls } = createFakeLlm({ "summary.v1": () => summaryOut, "improvements.v1": () => improvementsOut });
    await summarize(llm, lines, "en", "en");
    await analyzeSpeech(llm, lines, "pt", "en");
    expect(calls.map((c) => c.vars)).toEqual([
      { language: "inglês", native: "inglês" },
      { language: "português", native: "inglês" },
    ]);
  });

  it("the assembled prompts name the native language and leave no placeholder", () => {
    for (const name of ["hint.v1", "summary.v1", "improvements.v1"]) {
      const text = loadPrompt(name, { language: "português", native: "inglês" });
      expect(text, name).toContain("inglês");
      expect(text, name).not.toMatch(/\{\{\w+\}\}/);
    }
    expect(loadPrompt("hint.v1", { language: "português", native: "inglês" })).not.toContain("gloss_pt");
  });
});
