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
});
