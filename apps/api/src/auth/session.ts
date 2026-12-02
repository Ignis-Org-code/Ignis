import { createHmac, timingSafeEqual } from "node:crypto";

// Stateless session token: base64url(payload).base64url(HMAC-SHA256). Sent in an HttpOnly cookie.
export const SESSION_COOKIE = "ignis_session";
export const SESSION_TTL_S = 60 * 60 * 24 * 7;

type Payload = { uid: string; exp: number };

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest();

export function createSessionToken(userId: string, secret: string, now = Date.now()): string {
  const body = b64(JSON.stringify({ uid: userId, exp: Math.floor(now / 1000) + SESSION_TTL_S } satisfies Payload));
  return `${body}.${b64(sign(body, secret))}`;
}

/** Returns the user id, or null if the token is malformed, tampered with or expired. */
export function readSessionToken(token: string | undefined, secret: string, now = Date.now()): string | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const given = Buffer.from(mac, "base64url");
  const expected = sign(body, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as Payload;
    return typeof p.uid === "string" && p.exp > now / 1000 ? p.uid : null;
  } catch {
    return null;
  }
}
