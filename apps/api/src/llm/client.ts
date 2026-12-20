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

/** What one call was billed for. No text. */
export type LlmUsage = { provider: string; model: string; inputTokens: number; outputTokens: number };

export type LlmStreamRequest = Pick<LlmRequest<never>, "tier" | "prompt" | "vars" | "input" | "maxTokens" | "effort" | "timeoutMs"> & {
  /** Cancels the call; the stream then throws an LlmError "aborted". */
  signal?: AbortSignal;
  /**
   * Called once when the call ends, also when it was cancelled or failed, unless it never reached the model.
   * A cancelled call does not say how much it had written, so its output tokens come out low.
   */
  onUsage?: (u: LlmUsage) => void;
};

export type Llm = {
  json: <T>(req: LlmRequest<T>) => Promise<T>;
  /** Plain text as it is written. Never retried: whoever streams wants the text now or not at all. */
  stream: (req: LlmStreamRequest) => AsyncIterable<string>;
};

export class LlmError extends Error {
  constructor(
    readonly code: "invalid_output" | "refused" | "truncated" | "request_failed" | "timeout" | "aborted",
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

    async *stream(req: LlmStreamRequest) {
      const model = req.tier === "fast" ? opts.fastModel : opts.smartModel;
      const timeout = AbortSignal.timeout(req.timeoutMs ?? 30_000); // covers the whole stream, not only its start
      const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
      let stop: string | null = null;
      let usage: LlmUsage | null = null;
      try {
        const events = client.messages.stream(
          {
            model,
            max_tokens: req.maxTokens,
            system: loadPrompt(req.prompt, req.vars),
            messages: [{ role: "user", content: req.input }],
            output_config: { effort: req.effort ?? "low" },
            // Haiku 5.5 thinks by default, which only delays the first word here. Other models reject "disabled".
            ...(model.startsWith("claude-haiku-5") && { thinking: { type: "disabled" as const } }),
          },
          { signal, maxRetries: 0 },
        );
        for await (const ev of events) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield ev.delta.text;
          if (ev.type === "message_start") {
            const { input_tokens, output_tokens } = ev.message.usage;
            usage = { provider: "anthropic", model, inputTokens: input_tokens, outputTokens: output_tokens };
          }
          if (ev.type === "message_delta") {
            stop = ev.delta.stop_reason;
            if (usage) usage.outputTokens = ev.usage.output_tokens; // the running total, not an increment
          }
        }
      } catch (err) {
        if (!signal.aborted) throw new LlmError("request_failed", err instanceof Anthropic.APIError ? err.status : undefined);
      } finally {
        if (usage) req.onUsage?.(usage);
      }
      if (req.signal?.aborted) throw new LlmError("aborted");
      if (stop === "refusal") throw new LlmError("refused");
      if (stop === "max_tokens") throw new LlmError("truncated");
      if (!stop) throw new LlmError(timeout.aborted ? "timeout" : "request_failed");
    },
  };
}
