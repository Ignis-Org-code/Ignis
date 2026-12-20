import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { z } from "zod";

// The only place that talks to the Claude API. Everything else gets an `Llm`, so tests inject a fake
// and never need a key. Request and response bodies carry the user's speech: they are never logged.

export type LlmTier = "fast" | "smart";

export type LlmRequest<T> = {
  tier: LlmTier;
  /** Name of the prompt file in prompts/ (e.g. "hint.v1"). */
  prompt: string;
  /** Variables substituted into `{{name}}` placeholders of the prompt. */
  vars?: Record<string, string>;
  /** The data to work on (transcript etc.). Sent as the user turn, kept apart from the instructions. */
  input: string;
  /** JSON schema sent to the model (the structured-output contract). */
  jsonSchema: Record<string, unknown>;
  /** What we actually trust: the model's JSON is validated here. */
  schema: z.ZodType<T>;
  maxTokens: number;
  effort?: "low" | "medium" | "high";
  /** Per-call limits. A hint nobody sees within seconds is worthless, so it fails fast instead of using the defaults. */
  timeoutMs?: number;
  maxRetries?: number;
};

export type LlmStreamRequest = {
  tier: LlmTier;
  prompt: string;
  vars?: Record<string, string>;
  input: string;
  maxTokens: number;
  /** Abort what is in flight (the answer is no longer wanted). The stream then throws LlmError("aborted"). */
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type Llm = {
  json: <T>(req: LlmRequest<T>) => Promise<T>;
  /** Plain text as the model writes it, piece by piece. No retries: a late translation is worthless. */
  stream: (req: LlmStreamRequest) => AsyncIterable<string>;
};

export class LlmError extends Error {
  constructor(
    readonly code: "invalid_output" | "refused" | "truncated" | "request_failed" | "aborted",
    readonly status?: number,
  ) {
    super(code); // deliberately no provider message: it can echo request content
    this.name = "LlmError";
  }
}

const promptCache = new Map<string, string>();
export function loadPrompt(name: string, vars: Record<string, string> = {}): string {
  let text = promptCache.get(name);
  if (!text) {
    text = readFileSync(fileURLToPath(new URL(`../../prompts/${name}.md`, import.meta.url)), "utf8");
    promptCache.set(name, text);
  }
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** Every prompt the services use. Loaded at boot so a missing file stops the server, not the first hint. */
export const PROMPT_NAMES = ["hint.v1", "summary.v1", "improvements.v1", "translate.v1"];
export const preloadPrompts = () => PROMPT_NAMES.forEach((n) => loadPrompt(n));

export function createAnthropicLlm(opts: { apiKey: string; fastModel: string; smartModel: string; fetch?: typeof fetch }): Llm {
  const client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 2, timeout: 60_000, fetch: opts.fetch });

  return {
    async *stream(req: LlmStreamRequest): AsyncGenerator<string> {
      const model = req.tier === "fast" ? opts.fastModel : opts.smartModel;
      try {
        const stream = client.messages.stream(
          {
            model,
            max_tokens: req.maxTokens,
            system: loadPrompt(req.prompt, req.vars),
            messages: [{ role: "user", content: req.input }],
          },
          { maxRetries: 0, signal: req.signal, ...(req.timeoutMs !== undefined && { timeout: req.timeoutMs }) },
        );
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
        }
        if ((await stream.finalMessage()).stop_reason === "refusal") throw new LlmError("refused");
      } catch (err) {
        if (err instanceof LlmError) throw err;
        if (req.signal?.aborted || err instanceof Anthropic.APIUserAbortError) throw new LlmError("aborted");
        throw new LlmError("request_failed", err instanceof Anthropic.APIError ? err.status : undefined);
      }
    },

    async json<T>(req: LlmRequest<T>): Promise<T> {
      const model = req.tier === "fast" ? opts.fastModel : opts.smartModel;
      const params = {
        model,
        max_tokens: req.maxTokens,
        system: loadPrompt(req.prompt, req.vars),
        messages: [{ role: "user" as const, content: req.input }],
        output_config: { effort: req.effort ?? "low", format: { type: "json_schema" as const, schema: req.jsonSchema } },
      };
      // Only set what the caller chose: the SDK rejects an explicit `undefined` ("timeout must be an integer").
      const opts2 = {
        ...(req.timeoutMs !== undefined && { timeout: req.timeoutMs }),
        ...(req.maxRetries !== undefined && { maxRetries: req.maxRetries }),
      };
      let message;
      try {
        // The smart model can decline on a safety classifier; let the API retry on its fallback model.
        message =
          req.tier === "smart"
            ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, opts2)
            : await client.messages.create(params, opts2);
      } catch (err) {
        throw new LlmError("request_failed", err instanceof Anthropic.APIError ? err.status : undefined);
      }
      if (message.stop_reason === "refusal") throw new LlmError("refused");
      if (message.stop_reason === "max_tokens") throw new LlmError("truncated");
      const text = message.content.find((b) => b.type === "text");
      if (!text || text.type !== "text") throw new LlmError("invalid_output");
      let raw: unknown;
      try {
        raw = JSON.parse(text.text);
      } catch {
        throw new LlmError("invalid_output");
      }
      const parsed = req.schema.safeParse(raw);
      if (!parsed.success) throw new LlmError("invalid_output");
      return parsed.data;
    },
  };
}
