import type { FastifyInstance } from "fastify";
import type { Llm } from "./llm/client.js";
import type { SttProvider } from "./stt/types.js";

export type Capabilities = {
  stt: "elevenlabs" | "fake";
  hints: boolean;
  summary: boolean;
  translate: boolean;
  demoMode: boolean;
  /** Live translation can be switched on in a meeting. */
  liveTranslation: boolean;
  /** The voices of the other people are told apart. */
  diarization: boolean;
};

/**
 * What this server has switched on, so the room can warn before the meeting starts (#54).
 * Booleans and a provider label only: no keys, model names or URLs.
 */
export function describeCapabilities(deps: {
  stt: SttProvider;
  llm: Llm | null;
  demoMode: boolean;
  liveTranslation: boolean;
  diarization: boolean;
}): Capabilities {
  const ai = deps.llm !== null;
  return {
    stt: deps.stt.name === "elevenlabs" ? "elevenlabs" : "fake",
    hints: ai,
    summary: ai,
    translate: ai,
    demoMode: deps.demoMode,
    liveTranslation: ai && deps.liveTranslation,
    diarization: deps.diarization,
  };
}

export function registerCapabilities(app: FastifyInstance, caps: Capabilities) {
  app.get("/capabilities", { preHandler: app.requireAuth }, async () => caps);
}
