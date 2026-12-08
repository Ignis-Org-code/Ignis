import { randomBytes } from "node:crypto";

// One-time tickets for the live socket (#59). In production the page talks to the API through the
// Vercel rewrite, but the WebSocket goes straight to Render, where the session cookie (set for the
// Vercel address) never arrives. The page asks for a ticket over the authenticated HTTP route and
// presents it once when opening the socket.
//
// Held in memory: tickets live for seconds, and a restart only means asking for another one. With
// more than one API instance, issue and use would have to meet on the same instance.

export const WS_TOKEN_TTL_MS = 60_000;

type Entry = { userId: string; meetingId: string; expiresAt: number };

export type WsTokens = {
  issue(userId: string, meetingId: string): { token: string; expiresInS: number };
  /** Returns the person the ticket was issued to, or null. Always burns the ticket it is given. */
  consume(token: string, meetingId: string): string | null;
};

export function createWsTokens(opts: { ttlMs?: number; now?: () => number } = {}): WsTokens {
  const ttl = opts.ttlMs ?? WS_TOKEN_TTL_MS;
  const now = opts.now ?? Date.now;
  const tokens = new Map<string, Entry>();

  const prune = () => {
    const t = now();
    for (const [k, e] of tokens) if (e.expiresAt <= t) tokens.delete(k);
  };

  return {
    issue(userId, meetingId) {
      prune();
      const token = randomBytes(32).toString("base64url");
      tokens.set(token, { userId, meetingId, expiresAt: now() + ttl });
      return { token, expiresInS: Math.round(ttl / 1000) };
    },
    consume(token, meetingId) {
      const e = tokens.get(token);
      if (!e) return null;
      tokens.delete(token); // single use, even when it turns out to be for another meeting
      return e.expiresAt > now() && e.meetingId === meetingId ? e.userId : null;
    },
  };
}
