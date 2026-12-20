import { LlmError, type Llm } from "./client.js";

// LLM_PROVIDER=fake (#94): the whole product without a key or a network. Translations are the same words
// behind a tag ("[pt] Can you send it?"), streamed at a believable pace; hints and summaries are canned.

const CANNED: Record<string, unknown> = {
  "hint.v1": { suggestions: [{ suggestion: "postpone", gloss: "adiar", confidence: 0.9 }] },
  "summary.v1": { executive: "Resumo de exemplo (LLM_PROVIDER=fake).", topics: ["Exemplo"], decisions: [], nextSteps: [] },
  "improvements.v1": {
    improvements: [
      {
        dimension: "grammar",
        whatYouSaid: "I finish yesterday",
        betterVersion: "I finished yesterday",
        explanation: "Exemplo.",
        priority: 1,
      },
      { dimension: "vocabulary", whatYouSaid: "make a question", betterVersion: "ask a question", explanation: "Exemplo.", priority: 2 },
      { dimension: "strength", whatYouSaid: "That works for us.", explanation: "Exemplo.", priority: 3 },
    ],
  },
};

export function createDevLlm(opts: { wordMs?: number } = {}): Llm {
  const wordMs = opts.wordMs ?? 40;
  return {
    async json(req) {
      const parsed = req.schema.safeParse(CANNED[req.prompt]);
      if (!parsed.success) throw new LlmError("invalid_output");
      return parsed.data;
    },
    async *stream(req) {
      const said = /<fala>([\s\S]*)<\/fala>/.exec(req.input)?.[1] ?? "";
      // Made-up counts, about a token a word, so that usage has something to show.
      const usage = { provider: "fake", model: "fake", inputTokens: req.input.split(/\s+/).length, outputTokens: 0 };
      try {
        for (const word of [`[${req.vars?.code ?? "?"}]`, ...said.split(/\s+/).filter(Boolean)]) {
          await new Promise((r) => setTimeout(r, wordMs));
          if (req.signal?.aborted) throw new LlmError("aborted");
          usage.outputTokens++;
          yield `${word} `;
        }
      } finally {
        req.onUsage?.(usage);
      }
    },
  };
}
