// What the server has switched on (#71), so the room can warn before a meeting starts instead of the
// person finding out halfway through. GET /capabilities (see apps/api/src/capabilities.ts).
import { http } from "./http";

export type Capabilities = {
  stt: "elevenlabs" | "fake";
  hints: boolean;
  summary: boolean;
  translate: boolean;
  demoMode: boolean;
  /** Live translation in the meeting card (#97). Missing from older API versions: off. */
  liveTranslation?: boolean;
  /** The other people's voices are told apart. Missing from older API versions. */
  diarization?: boolean;
};

export type CapabilityWarning = "capsHintsOff" | "capsSummaryOff" | "capsSttFake";

export const getCapabilities = () => http<Capabilities>("GET", "/capabilities");

/** The warnings to show for these capabilities, most serious first. None when they are unknown. */
export function capabilityWarnings(caps: Capabilities | null): CapabilityWarning[] {
  if (!caps) return [];
  const out: CapabilityWarning[] = [];
  if (caps.stt === "fake") out.push("capsSttFake");
  if (!caps.hints) out.push("capsHintsOff");
  if (!caps.summary) out.push("capsSummaryOff");
  return out;
}
