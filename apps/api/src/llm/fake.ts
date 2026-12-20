import { LlmError, type Llm, type LlmRequest, type LlmStreamRequest } from "./client.js";

/**
 * Test double: answers each prompt from a handler, validated through the same schema as the real client.
 * `stream` answers text requests (translation); without it, streaming fails like an unreachable provider.
 */
export function createFakeLlm(
  handlers: Record<string, (req: LlmRequest<unknown>) => unknown | Promise<unknown>>,
  stream?: (req: LlmStreamRequest) => AsyncIterable<string>,
) {
  const calls: Array<{ prompt: string; tier: string; input: string; vars: Record<string, string> }> = [];
  const streamCalls: Array<{ prompt: string; tier: string; input: string; vars: Record<string, string> }> = [];
  const llm: Llm = {
    async json<T>(req: LlmRequest<T>): Promise<T> {
      calls.push({ prompt: req.prompt, tier: req.tier, input: req.input, vars: req.vars ?? {} });
      const h = handlers[req.prompt];
      if (!h) throw new LlmError("request_failed");
      const parsed = req.schema.safeParse(await h(req as LlmRequest<unknown>));
      if (!parsed.success) throw new LlmError("invalid_output");
      return parsed.data;
    },
    stream(req) {
      streamCalls.push({ prompt: req.prompt, tier: req.tier, input: req.input, vars: req.vars ?? {} });
      if (!stream) {
        return {
          [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new LlmError("request_failed")) }),
        };
      }
      return stream(req);
    },
  };
  return { llm, calls, streamCalls };
}
