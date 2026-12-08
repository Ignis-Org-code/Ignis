import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, http, isUnreachable, setUnauthorizedHandler } from "./http";

const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  vi.fn().mockResolvedValue(new Response(status === 204 ? null : JSON.stringify(body), { status, headers }));

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});

describe("http", () => {
  it("signs the person out when a request finds the session expired", async () => {
    vi.stubGlobal("fetch", reply(401, { error: "unauthorized" }));
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    await expect(http("GET", "/meetings")).rejects.toMatchObject({ status: 401 });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not treat a wrong password or the boot-time session check as an expired session", async () => {
    vi.stubGlobal("fetch", reply(401, { error: "invalid_credentials" }));
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    await expect(http("POST", "/auth/login", {})).rejects.toMatchObject({ code: "invalid_credentials" });
    await expect(http("GET", "/auth/me")).rejects.toBeInstanceOf(ApiError);
    expect(handler).not.toHaveBeenCalled();
  });

  it("reports how long to wait on 429", async () => {
    vi.stubGlobal("fetch", reply(429, { error: "rate_limited" }, { "retry-after": "12" }));
    await expect(http("POST", "/auth/login", {})).rejects.toMatchObject({ status: 429, retryAfterS: 12 });
  });

  it("turns a network failure into status 0, and 5xx counts as unreachable too", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const err = await http("GET", "/meetings").catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 0, code: "network" });
    expect(isUnreachable(err)).toBe(true);

    vi.stubGlobal("fetch", reply(503, {}));
    expect(isUnreachable(await http("GET", "/meetings").catch((e: unknown) => e))).toBe(true);
    vi.stubGlobal("fetch", reply(404, { error: "not_found" }));
    expect(isUnreachable(await http("GET", "/meetings/x").catch((e: unknown) => e))).toBe(false);
  });
});
