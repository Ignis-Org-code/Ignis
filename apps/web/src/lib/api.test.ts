import { afterEach, describe, expect, it, vi } from "vitest";
import { getMeeting } from "./api";

afterEach(() => vi.unstubAllGlobals());

const detail = (status: string) => ({
  meeting: { id: "m1", status, startedAt: "2026-12-06T10:00:00Z", durationS: null },
  segments: [],
  hints: [],
  translations: [],
  summary: null,
  improvements: [],
});

describe("getMeeting", () => {
  it.each(["live", "processing", "ready", "failed"])("keeps the %s status as the server sent it", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(detail(status)))));
    expect((await getMeeting("m1"))?.status).toBe(status);
  });
  it("is null when the meeting does not exist", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "not_found" }), { status: 404 })));
    expect(await getMeeting("nope")).toBeNull();
  });
});
