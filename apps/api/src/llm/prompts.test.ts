import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAnthropicLlm, PROMPT_NAMES, preloadPrompts } from "./client.js";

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

  describe("streaming", () => {
    const event = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;
    const head =
      event("message_start", {
        message: {
          id: "m",
          type: "message",
          role: "assistant",
          model: "m",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      }) + event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    const delta = (text: string) => event("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
    const tail = (stop: string) =>
      event("content_block_stop", { index: 0 }) +
      event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 3 } }) +
      event("message_stop", {});
    const sse = (body: string) => new Response(body, { headers: { "content-type": "text/event-stream" } });
    const llmWith = (fetchImpl: typeof fetch) =>
      createAnthropicLlm({ apiKey: "sk-ant-test", fastModel: "f", smartModel: "s", fetch: fetchImpl });
    const req = {
      tier: "fast" as const,
      prompt: "translate.v1",
      vars: { source: "inglês", target: "português" },
      input: "<fala>hi</fala>",
      maxTokens: 50,
    };
    const collect = async (it: AsyncIterable<string>) => {
      const out: string[] = [];
      for await (const p of it) out.push(p);
      return out;
    };

    it("yields the text as it is written, through the real SDK and with the translate prompt", async () => {
      let sent: { model: string; stream: boolean; system: string } | undefined;
      const llm = llmWith(async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return sse(head + delta("Olá") + delta(", tudo") + delta(" bem?") + tail("end_turn"));
      });
      expect(await collect(llm.stream(req))).toEqual(["Olá", ", tudo", " bem?"]);
      expect(sent).toMatchObject({ model: "f", stream: true });
      expect(sent!.system).toContain("tradutor simultâneo");
      expect(sent!.system).toContain("de inglês para português"); // variables filled in
    });

    it("turns a provider failure into LlmError with the status, and a refusal into refused", async () => {
      const down = llmWith(async () => new Response('{"type":"error","error":{"type":"overloaded_error","message":"x"}}', { status: 529 }));
      await expect(collect(down.stream(req))).rejects.toMatchObject({ name: "LlmError", code: "request_failed", status: 529 });
      const refusing = llmWith(async () => sse(head + delta("x") + tail("refusal")));
      await expect(collect(refusing.stream(req))).rejects.toMatchObject({ code: "refused" });
    });

    it("stops with LlmError('aborted') when the caller gives up mid-stream", async () => {
      const llm = llmWith(
        async (_url, init) =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode(head + delta("Olá")));
                init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
      );
      const ac = new AbortController();
      const got: string[] = [];
      const run = (async () => {
        for await (const p of llm.stream({ ...req, signal: ac.signal })) {
          got.push(p);
          ac.abort();
        }
      })();
      await expect(run).rejects.toMatchObject({ code: "aborted" });
      expect(got).toEqual(["Olá"]);
    });
  });
});
