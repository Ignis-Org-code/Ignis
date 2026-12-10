import { describe, expect, it } from "vitest";
import { categoryLabel, improvementLabel, isSpeechHabit } from "./categories";

describe("improvement categories (#67)", () => {
  it("names the known categories in both languages", () => {
    expect(categoryLabel("verb_tense", "pt")).toBe("Tempo verbal");
    expect(categoryLabel("verb_tense", "en")).toBe("Verb tense");
    expect(categoryLabel("false_friend", "pt")).toBe("Falso cognato");
    expect(categoryLabel("False-Friend", "en")).toBe("False friend");
  });

  it("makes an unknown category readable", () => {
    expect(categoryLabel("some_new_thing", "en")).toBe("Some new thing");
    expect(categoryLabel("idioms__and_more", "pt")).toBe("Idioms and more");
  });

  it("labels fillers and hesitations even without a category", () => {
    expect(improvementLabel({ dimension: "fillers", category: null }, "en")).toBe("Filler words");
    expect(improvementLabel({ dimension: "hesitations", category: null }, "pt")).toBe("Hesitações");
    expect(improvementLabel({ dimension: "grammar", category: null }, "en")).toBeNull();
    expect(isSpeechHabit({ dimension: "hesitations" })).toBe(true);
    expect(isSpeechHabit({ dimension: "grammar" })).toBe(false);
  });
});
