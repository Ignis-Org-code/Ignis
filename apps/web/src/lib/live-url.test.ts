import { afterEach, describe, expect, it, vi } from "vitest";
import { socketBase, socketUrl } from "./live";
import { LinkRejected } from "./socket-link";

afterEach(() => vi.unstubAllGlobals());

describe("socket address (#76)", () => {
  it("uses VITE_WS_URL when it is set, without a trailing slash", () => {
    expect(socketBase("wss://api.example.com/", { protocol: "https:", host: "app.example.com" })).toBe("wss://api.example.com");
  });
  it("falls back to this page's /api (development)", () => {
    expect(socketBase(undefined, { protocol: "http:", host: "localhost:5173" })).toBe("ws://localhost:5173/api");
    expect(socketBase("  ", { protocol: "https:", host: "app.example.com" })).toBe("wss://app.example.com/api");
  });
  it("asks for a one-time ticket and puts it in the address", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ token: "a+b/c", expiresInS: 60 })));
    vi.stubGlobal("fetch", fetchMock);
    expect(await socketUrl("m1", "wss://api")).toBe("wss://api/ws/meetings/m1?token=a%2Bb%2Fc");
    expect(fetchMock).toHaveBeenCalledWith("/api/meetings/m1/ws-token", expect.objectContaining({ method: "POST" }));
  });
  it.each([404, 409])("says the meeting is gone when the ticket answers %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "not_live" }), { status })));
    await expect(socketUrl("m1", "wss://api")).rejects.toBeInstanceOf(LinkRejected);
  });
  it("lets other failures through, so the link retries", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(socketUrl("m1", "wss://api")).rejects.not.toBeInstanceOf(LinkRejected);
  });
});
