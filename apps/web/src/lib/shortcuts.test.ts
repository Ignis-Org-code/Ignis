import { describe, expect, it } from "vitest";
import { defaultShortcuts, fromKey, isTaken, matches, shortcutText } from "./shortcuts";

const key = (code: string, mods: Partial<Record<"altKey" | "ctrlKey" | "shiftKey" | "metaKey", boolean>> = {}) => ({
  code,
  altKey: false,
  ctrlKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("shortcuts (#97)", () => {
  it("Alt+T translates and Alt+Space asks for a word, with no other modifier", () => {
    expect(matches(key("KeyT", { altKey: true }), defaultShortcuts.translate)).toBe(true);
    expect(matches(key("Space", { altKey: true }), defaultShortcuts.hint)).toBe(true);
    expect(matches(key("KeyT", { altKey: true, ctrlKey: true }), defaultShortcuts.translate)).toBe(false);
    expect(matches(key("KeyT"), defaultShortcuts.translate)).toBe(false);
  });

  it("only takes keys that cannot be typed by accident", () => {
    expect(fromKey(key("KeyT"))).toBeNull();
    expect(fromKey(key("Enter", { altKey: true }))).toBeNull();
    expect(fromKey(key("KeyL", { ctrlKey: true, shiftKey: true }))).toEqual({ code: "KeyL", alt: false, ctrl: true, shift: true });
  });

  it("refuses a shortcut already in use", () => {
    expect(isTaken(defaultShortcuts, "translate", defaultShortcuts.hint)).toBe(true);
    expect(isTaken(defaultShortcuts, "translate", defaultShortcuts.translate)).toBe(false);
    expect(isTaken(defaultShortcuts, "hint", fromKey(key("Digit2", { altKey: true }))!)).toBe(true);
  });

  it("reads as text", () => {
    expect(shortcutText(defaultShortcuts.translate, "Espaço")).toBe("Alt+T");
    expect(shortcutText(defaultShortcuts.hint, "Espaço")).toBe("Alt+Espaço");
  });
});
