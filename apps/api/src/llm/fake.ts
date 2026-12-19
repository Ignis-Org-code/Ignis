import { LlmError, type Llm, type LlmRequest, type LlmStreamRequest } from "./client.js";

/**
 * Test double: answers each prompt from a handler, validated through the same schema as the real client.
 * `stream` gives the chunks of a streamed answer; like the real one it stops when the signal aborts.
 */
export function createFakeLlm(
  handlers: Record<string, (req: LlmRequest<unknown>) => unknown | Promise<unknown>>,
  stream?: (req: LlmStreamRequest) => AsyncIterable<string>,
) {
  const calls: Array<{ prompt: string; tier: string; input: string; vars: Record<string, string> }> = [];
  const llm: Llm = {
    async json<T>(req: LlmRequest<T>): Promise<T> {
      calls.push({ prompt: req.prompt, tier: req.tier, input: req.input, vars: req.vars ?? {} });
      const h = handlers[req.prompt];
      if (!h) throw new LlmError("request_failed");
      const parsed = req.schema.safeParse(await h(req as LlmRequest<unknown>));
      if (!parsed.success) throw new LlmError("invalid_output");
      return parsed.data;
    },
    async *stream(req) {
      calls.push({ prompt: req.prompt, tier: req.tier, input: req.input, vars: req.vars ?? {} });
      if (!stream) throw new LlmError("request_failed");
      for await (const chunk of stream(req)) {
        if (req.signal?.aborted) throw new LlmError("aborted");
        yield chunk;
      }
      if (req.signal?.aborted) throw new LlmError("aborted");
    },
  };
  return { llm, calls };
}
