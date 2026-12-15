// Calls to the API. In development Vite proxies /api to the backend, in production the host does,
// so the session cookie is same-origin and no CORS is involved.
//
// Every failure becomes an ApiError so screens do not each invent their own handling:
//   status 0   the server could not be reached (network down, API restarting)
//   status 401 the session is gone: the unauthorized handler signs the person out (sign-in/up excepted)
//   status 429 too many attempts; `retryAfterS` says how long to wait

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterS?: number,
    /** Validation problems from a 400, as "field: message" (for example "name: Too small"). */
    readonly issues: string[] = [],
  ) {
    super(code);
    this.name = "ApiError";
  }
}

/** Paths where a 401 is an answer ("wrong password", "no session yet"), not an expired session. */
const QUIET_401 = new Set(["/auth/login", "/auth/signup", "/auth/me", "/auth/logout"]);
let onUnauthorized: (() => void) | null = null;

/** Called once by the app shell: what to do when a request finds the session expired. */
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

export async function http<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string; issues?: unknown } & T;
  if (!res.ok) {
    if (res.status === 401 && !QUIET_401.has(path)) onUnauthorized?.();
    const wait = Number(res.headers.get("retry-after"));
    const issues = Array.isArray(data.issues) ? data.issues.filter((i): i is string => typeof i === "string") : [];
    throw new ApiError(res.status, data.error ?? "request_failed", Number.isFinite(wait) && wait > 0 ? wait : undefined, issues);
  }
  return data;
}

/** True when retrying later may work: no connection, or the server is failing. */
export const isUnreachable = (err: unknown) => err instanceof ApiError && (err.status === 0 || err.status >= 500);
