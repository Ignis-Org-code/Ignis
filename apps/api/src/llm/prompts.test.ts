import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAnthropicLlm, PROMPT_NAMES, preloadPrompts, type LlmUsage } from "./client.js";

describe("prompts", () => {
  it("all load at boot, and the list matches the files shipped in prompts/", () => {
    expect(() => preloadPrompts()).not.toThrow();
    const files = readdirSync(fileURLToPath(new URL("../../prompts", import.meta.url)))
      .map((f) => f.replace(/\.md$/, ""))
      .sort();
    expect(files).toEqual([...PROMPT_NAMES].sort());
  });
});

describe("anthropic client", () => {
  // Real-SDK request path with a stubbed network: catches option mistakes the fake LLM cannot see
  // (an explicit `timeout: undefined` once made every summary fail).
  const reply = () =>
    new Response(
      JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "m",
        content: [{ type: "text", text: '{"ok":true}' }],
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      { headers: { "content-type": "application/json" } },
    );
  const req = (tier: "fast" | "smart", extra = {}) => ({
    tier,
    prompt: "hint.v1",
    input: "x",
    jsonSchema: { type: "object" },
    schema: z.object({ ok: z.boolean() }),
    maxTokens: 10,
    ...extra,
  });

  it.each(["fast", "smart"] as const)("sends a %s request with and without per-call limits", async (tier) => {
    const llm = createAnthropicLlm({ apiKey: "sk-ant-test", fastModel: "f", smartModel: "s", fetch: async () => reply() });
    await expect(llm.json(req(tier))).resolves.toEqual({ ok: true });
    await expect(llm.json(req(tier, { timeoutMs: 8000, maxRetries: 0 }))).resolves.toEqual({ ok: true });
  });

  describe("stream", () => {
    const vars = { from: "inglês", to: "português", code: "pt" };
    const sse = (events: object[]) => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    const start = [
      {
        type: "message_start",
        message: {
          id: "m",
          type: "message",
          role: "assistant",
          model: "m",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 210, output_tokens: 1 },
        },
      },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      ...["Bom", " dia"].map((text) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
    ];
    const end = (stop_reason: string) => [
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: "message_stop" },
    ];
    const streamOf = (body: string | ReadableStream, status = 200) =>
      new Response(body, { status, headers: { "content-type": status === 200 ? "text/event-stream" : "application/json" } });

    function setup(respond: (signal?: AbortSignal | null) => Response, fastModel = "claude-haiku-5-5") {
      const sent: Record<string, unknown>[] = [];
      const llm = createAnthropicLlm({
        apiKey: "sk-ant-test",
        fastModel,
        smartModel: "s",
        fetch: async (_url, init) => {
          sent.push(JSON.parse(String(init?.body)));
          return respond(init?.signal);
        },
      });
      const run = async (
        extra: { signal?: AbortSignal; timeoutMs?: number; onUsage?: (u: LlmUsage) => void } = {},
        onChunk?: () => void,
      ) => {
        const got: string[] = [];
        for await (const c of llm.stream({ tier: "fast", prompt: "translate.v1", vars, input: "x", maxTokens: 10, ...extra })) {
          got.push(c);
          onChunk?.();
        }
        return got;
      };
      return { run, sent };
    }
    /** Sends the beginning and then hangs, like a stalled connection; a real fetch breaks the body on abort. */
    const stalled = (signal?: AbortSignal | null) =>
      streamOf(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(sse(start)));
            signal?.addEventListener("abort", () => c.error(signal.reason));
          },
        }),
      );

    it("gives the text in pieces, with the languages in the prompt and thinking off on Haiku 5.5", async () => {
      const { run, sent } = setup(() => streamOf(sse([...start, ...end("end_turn")])));
      expect(await run()).toEqual(["Bom", " dia"]);
      expect(sent[0]).toMatchObject({ stream: true, thinking: { type: "disabled" }, output_config: { effort: "low" } });
      expect(sent[0]!.system).toContain("de inglês para português");
    });

    it("does not send `thinking` to models that refuse to turn it off", async () => {
      const { run, sent } = setup(() => streamOf(sse([...start, ...end("end_turn")])), "claude-sonnet-5-5");
      await run();
      expect(sent[0]).not.toHaveProperty("thinking");
    });

    it("turns every bad ending into a typed error, and never retries", async () => {
      const ending = (reason: string) => setup(() => streamOf(sse([...start, ...end(reason)]))).run();
      await expect(ending("refusal")).rejects.toMatchObject({ code: "refused" });
      await expect(ending("max_tokens")).rejects.toMatchObject({ code: "truncated" });
      await expect(setup(() => streamOf(sse(start))).run()).rejects.toMatchObject({ code: "request_failed" }); // cut in the middle
      const down = setup(() => streamOf('{"type":"error","error":{"type":"overloaded_error","message":"x"}}', 529));
      await expect(down.run()).rejects.toMatchObject({ code: "request_failed", status: 529 });
      expect(down.sent).toHaveLength(1);
    });

    it("says what the call used, once, even when cancelled, and nothing when it never reached the model", async () => {
      const used: LlmUsage[] = [];
      const onUsage = (u: LlmUsage) => used.push(u);
      await setup(() => streamOf(sse([...start, ...end("end_turn")]))).run({ onUsage });
      expect(used).toEqual([{ provider: "anthropic", model: "claude-haiku-5-5", inputTokens: 210, outputTokens: 2 }]);

      const abort = new AbortController();
      await expect(setup(stalled).run({ signal: abort.signal, onUsage }, () => abort.abort())).rejects.toThrow();
      expect(used).toHaveLength(2);
      expect(used[1]).toMatchObject({ inputTokens: 210 });

      await expect(setup(() => streamOf("{}", 529)).run({ onUsage })).rejects.toThrow();
      expect(used).toHaveLength(2);
    });

    it("stops when cancelled and when it takes too long", async () => {
      const abort = new AbortController();
      await expect(setup(stalled).run({ signal: abort.signal }, () => abort.abort())).rejects.toMatchObject({ code: "aborted" });
      await expect(setup(stalled).run({ timeoutMs: 100 })).rejects.toMatchObject({ code: "timeout" });
    });
  });
});
