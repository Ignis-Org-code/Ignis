import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilityWarnings, getCapabilities, type Capabilities } from "./capabilities";

afterEach(() => vi.unstubAllGlobals());

const caps = (over: Partial<Capabilities>): Capabilities => ({
  stt: "elevenlabs",
  hints: true,
  summary: true,
  translate: true,
  demoMode: false,
  ...over,
});

describe("capability warnings (#71)", () => {
  it.each([
    [{}, []],
    [{ hints: false }, ["capsHintsOff"]],
    [{ summary: false }, ["capsSummaryOff"]],
    [{ stt: "fake" as const }, ["capsSttFake"]],
    [{ hints: false, summary: false }, ["capsHintsOff", "capsSummaryOff"]],
    [{ stt: "fake" as const, hints: false }, ["capsSttFake", "capsHintsOff"]],
    [{ stt: "fake" as const, summary: false }, ["capsSttFake", "capsSummaryOff"]],
    [{ stt: "fake" as const, hints: false, summary: false }, ["capsSttFake", "capsHintsOff", "capsSummaryOff"]],
  ])("%j warns %j", (over, expected) => {
    expect(capabilityWarnings(caps(over))).toEqual(expected);
  });

  it("warns about nothing while the answer is unknown (failed or pending)", () => {
    expect(capabilityWarnings(null)).toEqual([]);
  });

  it("reads GET /capabilities", async () => {
    const body = caps({ hints: false });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body)));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getCapabilities()).toEqual(body);
    expect(fetchMock).toHaveBeenCalledWith("/api/capabilities", expect.objectContaining({ method: "GET" }));
  });
});
