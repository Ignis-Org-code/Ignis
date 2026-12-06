import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PROMPT_NAMES, preloadPrompts } from "./client.js";

describe("prompts", () => {
  it("all load at boot, and the list matches the files shipped in prompts/", () => {
    expect(() => preloadPrompts()).not.toThrow();
    const files = readdirSync(fileURLToPath(new URL("../../prompts", import.meta.url)))
      .map((f) => f.replace(/\.md$/, ""))
      .sort();
    expect(files).toEqual([...PROMPT_NAMES].sort());
  });
});
