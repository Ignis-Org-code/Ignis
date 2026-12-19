import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dictionaries } from "./i18n";
import { hasVoices, keyOf, SPEAKER_TONES, speakerName, speakerTone } from "./speakers";

const { pt } = dictionaries;

describe("speaker names (#100)", () => {
  it.each([
    ["me", true, "Você"],
    ["others:0", true, "Participante 1"],
    ["others:1", true, "Participante 2"],
    ["others:0", false, "Participante"],
    ["room:1", false, "Pessoa 2"],
    [null, true, "Participante"],
  ])("%s (numbered: %s) is %s", (key, numbered, name) => {
    expect(speakerName(pt, key, numbered)).toBe(name);
  });

  it("uses the channel when the API sends no voice, and keeps an unknown voice unknown", () => {
    expect(keyOf({ speaker: "me" })).toBe("me");
    expect(keyOf({ speaker: "others" })).toBe("others:0");
    expect(keyOf({ speaker: "others", speakerKey: null })).toBeNull();
    expect(speakerName(pt, null, true, "…")).toBe("…");
  });

  it("numbers participants only when voices are told apart", () => {
    const one = [{ speaker: "others" as const, speakerKey: "others:0" }];
    expect(hasVoices(one)).toBe(false);
    expect(hasVoices([...one, { speaker: "others", speakerKey: "others:1" }])).toBe(true);
    expect(hasVoices(one, true)).toBe(true);
  });

  it("repeats the colours after the last one", () => {
    expect(speakerTone(`others:${SPEAKER_TONES}`)).toBe(0);
    expect(speakerTone("me")).toBe("me");
    expect(speakerTone(null)).toBe("none");
  });
});

describe("speaker colours", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it.each(["dark", "light"])("can be read on every surface of the %s theme (4.5:1)", (theme) => {
    const block = css.split(`[data-theme="${theme}"] {`)[1]!.split("}")[0]!;
    const token = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(block)![1]!;
    for (const on of ["surface", "surface-2"])
      for (const voice of ["muted", "accent-ink", ...Array.from({ length: SPEAKER_TONES }, (_, i) => `voice-${i}`)])
        expect(contrast(token(voice), token(on)), `${voice} on ${on}`).toBeGreaterThanOrEqual(4.5);
  });
});
