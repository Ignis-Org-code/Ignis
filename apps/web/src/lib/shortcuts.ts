// Keyboard shortcuts of the live meeting (#97): Alt+T switches live translation, Alt+Space asks for a
// word. The person can change both on the room page. Alt+1…3 (use a suggestion) are fixed.
import { useSyncExternalStore } from "react";

export type ShortcutAction = "translate" | "hint";
export type Shortcut = { code: string; alt: boolean; ctrl: boolean; shift: boolean };
export type Shortcuts = Record<ShortcutAction, Shortcut>;

const STORAGE = "ignis.shortcuts";
const alt = (code: string): Shortcut => ({ code, alt: true, ctrl: false, shift: false });
export const defaultShortcuts: Shortcuts = { translate: alt("KeyT"), hint: alt("Space") };

type Key = Pick<KeyboardEvent, "code" | "altKey" | "ctrlKey" | "shiftKey" | "metaKey">;

export const matches = (e: Key, s: Shortcut) =>
  e.code === s.code && e.altKey === s.alt && e.ctrlKey === s.ctrl && e.shiftKey === s.shift && !e.metaKey;

const same = (a: Shortcut, b: Shortcut) => a.code === b.code && a.alt === b.alt && a.ctrl === b.ctrl && a.shift === b.shift;

/** The shortcut this key press stands for, or null if it cannot be one (no Alt or Ctrl, or not a letter, digit, F-key or space). */
export function fromKey(e: Key): Shortcut | null {
  if (e.metaKey || (!e.altKey && !e.ctrlKey) || !/^(Key[A-Z]|Digit\d|F\d{1,2}|Space)$/.test(e.code)) return null;
  return { code: e.code, alt: e.altKey, ctrl: e.ctrlKey, shift: e.shiftKey };
}

/** Already used by the other action, or by Alt+1…3. */
export const isTaken = (all: Shortcuts, action: ShortcutAction, s: Shortcut) =>
  (s.alt && !s.ctrl && !s.shift && /^Digit[1-3]$/.test(s.code)) ||
  (Object.keys(all) as ShortcutAction[]).some((a) => a !== action && same(all[a], s));

export const shortcutText = (s: Shortcut, space: string) =>
  [s.ctrl && "Ctrl", s.alt && "Alt", s.shift && "Shift", s.code === "Space" ? space : s.code.replace(/^(Key|Digit)/, "")]
    .filter(Boolean)
    .join("+");

const valid = (s: unknown): s is Shortcut => {
  const x = s as Shortcut | null;
  return !!x && typeof x.code === "string" && [x.alt, x.ctrl, x.shift].every((b) => typeof b === "boolean") && (x.alt || x.ctrl);
};

export function loadShortcuts(): Shortcuts {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? "{}") as Partial<Record<ShortcutAction, unknown>> | null;
    return {
      translate: valid(raw?.translate) ? raw.translate : defaultShortcuts.translate,
      hint: valid(raw?.hint) ? raw.hint : defaultShortcuts.hint,
    };
  } catch {
    return defaultShortcuts;
  }
}

let current: Shortcuts | null = null;
const listeners = new Set<() => void>();
export const getShortcuts = () => (current ??= loadShortcuts());

export function setShortcuts(next: Shortcuts) {
  current = next;
  try {
    localStorage.setItem(STORAGE, JSON.stringify(next));
  } catch {
    /* storage unavailable: the choice lasts until the page closes */
  }
  listeners.forEach((l) => l());
}

export const useShortcuts = () =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, getShortcuts);
