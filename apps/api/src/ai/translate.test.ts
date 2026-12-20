import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LlmError, type LlmStreamRequest } from "../llm/client.js";
import { createFakeLlm } from "../llm/fake.js";
import { createTranslator, sentencesOf, splitChunks, type TranslationPartial } from "./translate.js";

const PAIR = { source: "en", target: "pt" } as const;
const sayings = (n: number) => Array.from({ length: n }, (_, i) => `w${i + 1}`).join(" ");

describe("text helpers", () => {
  it("locks finished sentences and leaves the open one", () => {
    const { closed, open } = splitChunks("Hello there. How are you? I was thinking about the");
    expect(closed.map((c) => c.join(" "))).toEqual(["Hello there.", "How are you?"]);
    expect(open.join(" ")).toBe("I was thinking about the");
  });

  it("does not treat a sentence end as final until more words follow, nor an abbreviation as an end", () => {
    expect(splitChunks("Hello there.").closed).toEqual([]);
    expect(splitChunks("Ask Dr. Silva about it today").closed).toEqual([]);
    expect(splitChunks("I think so. Yes").closed.map((c) => c.join(" "))).toEqual(["I think so."]);
  });

  it("cuts a long run without punctuation at its last comma, or just before the last three words", () => {
    const withComma = splitChunks(`${sayings(8)}, ${sayings(14)}`, 18);
    expect(withComma.closed[0]!.at(-1)).toBe("w8,");
    const none = splitChunks(sayings(25), 18);
    expect(none.closed[0]).toHaveLength(15);
    expect(none.open.length).toBe(10);
  });

  it("sentencesOf keeps a final sentence without punctuation", () => {
    expect(sentencesOf("Yes. We can do that, sure. And then")).toEqual(["Yes.", "We can do that, sure.", "And then"]);
    expect(sentencesOf("")).toEqual([]);
  });
});

/** A model whose answers the test writes by hand, one call at a time. */
function controlled() {
  type Call = { fala: string; input: string; aborted: boolean; push: (t: string) => void; end: () => void; fail: (e: Error) => void };
  const calls: Call[] = [];
  const stream = (req: LlmStreamRequest): AsyncIterable<string> => ({
    [Symbol.asyncIterator]() {
      const queue: Array<string | null | Error> = [];
      let wake: (() => void) | null = null;
      const poke = () => wake?.();
      const call: Call = {
        fala: /<fala>([\s\S]*)<\/fala>/.exec(req.input)![1]!,
        input: req.input,
        aborted: false,
        push: (t) => (queue.push(t), poke()),
        end: () => (queue.push(null), poke()),
        fail: (e) => (queue.push(e), poke()),
      };
      req.signal?.addEventListener("abort", () => {
        call.aborted = true;
        queue.push(new LlmError("aborted"));
        poke();
      });
      calls.push(call);
      return {
        async next() {
          while (!queue.length) await new Promise<void>((r) => (wake = r));
          const v = queue.shift()!;
          if (v === null) return { done: true as const, value: undefined };
          if (v instanceof Error) throw v;
          return { done: false as const, value: v };
        },
      };
    },
  });
  return { calls, llm: createFakeLlm({}, stream).llm };
}

describe("live translator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(config = {}) {
    const m = controlled();
    const partials: TranslationPartial[] = [];
    const errors: Array<[string, string]> = [];
    const tr = createTranslator({
      llm: m.llm,
      config,
      handlers: { onPartial: (p) => partials.push(p), onError: (u, c) => errors.push([u, c]) },
    });
    const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    return { ...m, tr, partials, errors, tick };
  }

  it("waits for three words and a moment of calm, then streams the translation as it is written", async () => {
    const t = setup();
    t.tr.partial("u1", "others:0", "Can you", PAIR);
    await t.tick(2000);
    expect(t.calls).toHaveLength(0); // too short to be worth a call

    t.tr.partial("u1", "others:0", "Can you send", PAIR);
    await t.tick(299);
    expect(t.calls).toHaveLength(0);
    await t.tick(1);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.fala).toBe("Can you send");

    t.calls[0]!.push("Você");
    await t.tick(100);
    t.calls[0]!.push(" pode enviar");
    await t.tick(100);
    t.calls[0]!.end();
    await t.tick(0);
    expect(t.partials.map((p) => p.text)).toEqual(["Você", "Você pode enviar", "Você pode enviar"]);
    expect(t.partials.every((p) => p.speakerKey === "others:0" && p.utterance === "u1" && p.stableChars === 0)).toBe(true);
  });

  it("makes one call at a time and sends the newest text, with the previous draft, as soon as it can", async () => {
    const t = setup();
    t.tr.partial("u1", null, "I think we need", PAIR);
    await t.tick(300);
    t.tr.partial("u1", null, "I think we need to postpone", PAIR); // while the first call is still running
    await t.tick(3000);
    expect(t.calls).toHaveLength(1);

    t.calls[0]!.push("Acho que precisamos");
    t.calls[0]!.end();
    await t.tick(0);
    await t.tick(800); // the minimum gap between two calls
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]!.fala).toBe("I think we need to postpone");
    expect(t.calls[1]!.input).toContain("<rascunho_anterior>Acho que precisamos</rascunho_anterior>");
  });

  it("never waits more than the maximum while the text keeps changing", async () => {
    const t = setup();
    for (let i = 0; i < 20; i++) {
      t.tr.partial("u1", null, `${sayings(3)} extra${i}`, PAIR);
      await t.tick(100); // always changing: the calm never comes
    }
    expect(t.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("locks a finished sentence once, then translates only the open one and reports how much is stable", async () => {
    const t = setup();
    t.tr.partial("u1", "others:1", "Hello there. How are you doing", PAIR);
    await t.tick(0);
    expect(t.calls).toHaveLength(1); // a finished sentence is locked at once
    expect(t.calls[0]!.fala).toBe("Hello there.");
    t.calls[0]!.push("Olá.");
    t.calls[0]!.end();
    await t.tick(0);
    expect(t.partials).toHaveLength(0); // nothing flashes in between: the screen keeps its last draft

    await t.tick(800);
    expect(t.calls[1]!.fala).toBe("How are you doing");
    expect(t.calls[1]!.input).toContain("<contexto>\nHello there. => Olá.\n</contexto>");
    t.calls[1]!.push("Como vai você");
    t.calls[1]!.end();
    await t.tick(0);
    expect(t.partials.at(-1)).toMatchObject({ text: "Olá. Como vai você", stableChars: 4 });
  });

  it("drops a lock when the speech service rewrites earlier words", async () => {
    const t = setup();
    t.tr.partial("u1", null, "Hello there. How are you doing", PAIR);
    await t.tick(0);
    t.calls[0]!.push("Olá.");
    t.calls[0]!.end();
    await t.tick(900);
    t.calls[1]!.end();
    await t.tick(0);
    const before = t.calls.length;

    t.tr.partial("u1", null, "Hell oh there. How are you doing", PAIR); // the first words changed
    await t.tick(2000);
    expect(t.calls.length).toBeGreaterThan(before);
    expect(t.calls.at(-1)!.fala).toBe("Hell oh there.");
  });

  it("final reuses what is already translated and only asks for the rest", async () => {
    const t = setup();
    t.tr.partial("u1", null, "Hello there. How are you doing", PAIR);
    await t.tick(0);
    t.calls[0]!.push("Olá.");
    t.calls[0]!.end();
    await t.tick(0);

    const final = t.tr.final("u1", "Hello there. How are you?", PAIR);
    await t.tick(0);
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]!.fala).toBe("How are you?");
    t.calls[1]!.push("Como vai?");
    t.calls[1]!.end();
    await expect(final).resolves.toBe("Olá. Como vai?");
  });

  it("final cancels the draft that is still being written", async () => {
    const t = setup();
    t.tr.partial("u1", null, "I will send it", PAIR);
    await t.tick(300);
    expect(t.calls[0]!.aborted).toBe(false);
    const final = t.tr.final("u1", "I will send it tomorrow.", PAIR);
    await t.tick(0);
    expect(t.calls[0]!.aborted).toBe(true);
    t.calls[1]!.push("Eu envio amanhã.");
    t.calls[1]!.end();
    await expect(final).resolves.toBe("Eu envio amanhã.");
    t.partials.length = 0;
    await t.tick(5000);
    expect(t.partials).toEqual([]); // the cancelled draft says nothing more
  });

  it("a failed call is reported, does not loop on the same text, and the next change tries again", async () => {
    const t = setup();
    t.tr.partial("u1", null, "one two three", PAIR);
    await t.tick(300);
    t.calls[0]!.fail(new LlmError("request_failed", 529));
    await t.tick(0);
    t.calls[1]!.fail(new LlmError("request_failed", 529)); // the one retry fails too
    await t.tick(5000);
    expect(t.errors).toEqual([["u1", "request_failed"]]);
    expect(t.calls).toHaveLength(2);

    t.tr.partial("u1", null, "one two three four", PAIR);
    await t.tick(1000);
    expect(t.calls).toHaveLength(3);
  });

  it("a failed final is an error for the caller", async () => {
    const t = setup();
    const final = t.tr.final("u9", "Hello.", PAIR);
    const assertion = expect(final).rejects.toMatchObject({ code: "request_failed" });
    await t.tick(0);
    t.calls[0]!.fail(new LlmError("request_failed"));
    await t.tick(0);
    t.calls[1]!.fail(new LlmError("request_failed")); // and the retry
    await assertion;
  });

  it("stop cancels everything and ignores what comes next", async () => {
    const t = setup();
    t.tr.partial("u1", null, "one two three", PAIR);
    await t.tick(300);
    t.tr.stop();
    await t.tick(0);
    expect(t.calls[0]!.aborted).toBe(true);
    t.tr.partial("u2", null, "four five six", PAIR);
    await t.tick(5000);
    expect(t.calls).toHaveLength(1);
    expect(t.partials).toEqual([]);
    expect(t.errors).toEqual([]);
  });

  it("limits the calls in flight across utterances", async () => {
    const t = setup({ maxConcurrent: 1 });
    t.tr.partial("a", null, "one two three", PAIR);
    t.tr.partial("b", null, "four five six", PAIR);
    await t.tick(300);
    expect(t.calls).toHaveLength(1);
    t.calls[0]!.end();
    await t.tick(900);
    expect(t.calls).toHaveLength(2);
  });

  it("does not hammer the model when locking a sentence keeps failing, and eventually skips it", async () => {
    const t = setup();
    t.tr.partial("u1", null, "Hello there. How are you doing", PAIR);
    await t.tick(0);
    for (let i = 0; i < 12; i++) {
      t.calls.at(-1)!.fail(new LlmError("request_failed"));
      await t.tick(1000);
    }
    expect(t.calls.length).toBeLessThanOrEqual(8); // backing off, not a loop
    expect(t.calls.some((c) => c.fala === "How are you doing")).toBe(true); // skipped after three failures
  });

  it("keeps the earlier draft on screen until the new call has caught up with it", async () => {
    const t = setup();
    t.tr.partial("u1", null, "one two three", PAIR);
    await t.tick(300);
    t.calls[0]!.push("Um dois três quatro");
    t.calls[0]!.end();
    await t.tick(0);
    t.partials.length = 0;

    t.tr.partial("u1", null, "one two three four", PAIR);
    await t.tick(900);
    t.calls[1]!.push("Um"); // the new call starts from nothing: must not shrink the screen
    await t.tick(200);
    t.calls[1]!.push(" dois três quatro cinco");
    await t.tick(200);
    t.calls[1]!.end();
    await t.tick(0);
    expect(t.partials.map((p) => p.text)).toEqual(["Um dois três quatro cinco", "Um dois três quatro cinco"]);
  });

  it("retries once a call that fails before anything arrived, but never one that already showed text", async () => {
    const t = setup();
    t.tr.partial("u1", null, "one two three", PAIR);
    await t.tick(300);
    t.calls[0]!.fail(new LlmError("request_failed")); // stalled connection: no text yet
    await t.tick(0);
    expect(t.calls).toHaveLength(2); // retried at once, same text
    expect(t.calls[1]!.fala).toBe("one two three");
    t.calls[1]!.push("Um dois");
    await t.tick(100);
    t.calls[1]!.fail(new LlmError("request_failed")); // fails after text: not repeated
    await t.tick(0);
    expect(t.calls).toHaveLength(2);
    expect(t.errors).toEqual([["u1", "request_failed"]]);
  });
});
