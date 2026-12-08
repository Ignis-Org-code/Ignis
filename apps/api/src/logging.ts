import { randomUUID } from "node:crypto";
import { LogController, type FastifyInstance, type FastifyRequest } from "fastify";

/**
 * Logging standard for the API. See docs/logging.md for the rules; the short version:
 * one JSON line per event, the message is a stable event name ("auth.login_failed"), data goes in
 * fields, and secrets, credentials and meeting content (transcripts, audio) never reach a log.
 */

/**
 * Request line for the logs, without the query string: the live socket carries its one-time ticket
 * there (`?token=`), and secrets must not end up in log storage.
 */
export const stripQuery = (url: string | undefined) => (url ?? "").split("?")[0]!;

export const logSerializers = {
  req: (req: FastifyRequest) => ({
    method: req.method,
    url: stripQuery(req.url),
    host: req.headers.host,
    remoteAddress: req.ip,
  }),
  res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
  err: (err: Error & { code?: string }) => ({
    type: err.name,
    message: err.message,
    code: err.code,
    stack: err.stack ?? "",
  }),
};

/** Paths scrubbed from every log line, as a safety net on top of "do not log secrets". */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.apiKey",
];

export type LoggerOptions = { level: string; env: string; stream?: { write(msg: string): void } };

/** Pino options shared by the server and the tests. Output is JSON, with the level as a word. */
export function buildLogger({ level, env, stream }: LoggerOptions) {
  return {
    level,
    base: { service: "ignis-api", env },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    formatters: { level: (label: string) => ({ level: label }) },
    serializers: logSerializers,
    redact: REDACT_PATHS,
    ...(stream ? { stream } : {}),
  };
}

export const REQUEST_ID_HEADER = "x-request-id";

/** Fastify options that go with the logger: request ids, and a quiet health check. */
export const requestLoggingOptions = {
  // Not `requestIdHeader`: Fastify would then trust the header as it is. genReqId reads it itself.
  requestIdHeader: false as const,
  // Keep a proxy-supplied id (Vercel, Render) only if it looks sane, so a client cannot inject junk into the logs.
  genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => {
    const given = req.headers[REQUEST_ID_HEADER];
    return typeof given === "string" && /^[\w.:-]{1,100}$/.test(given) ? given : randomUUID();
  },
  logController: new LogController({
    requestIdLogLabel: "reqId",
    // Render pings /health every few seconds; those lines would drown out everything else.
    disableRequestLogging: (req: { url?: string }) => stripQuery(req.url) === "/health",
  }),
};

/** Echoes the request id so a user can quote it, and logs failures in one consistent shape. */
export function registerRequestLogging(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    reply.header(REQUEST_ID_HEADER, req.id);
  });

  app.setNotFoundHandler((req, reply) => {
    req.log.warn({ event: "http.not_found" }, "route not found");
    return reply.code(404).send({ error: "not_found" });
  });

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ event: "http.error", err }, "unhandled error");
    else req.log.warn({ event: "http.client_error", status, reason: err.message }, "request rejected");
    return reply.code(status).send({ error: status >= 500 ? "internal_error" : (err as { code?: string }).code ?? "bad_request", requestId: req.id });
  });
}

/** Adds the signed-in user to every later line of this request. */
export function bindUser(req: FastifyRequest, reply: { log: FastifyRequest["log"] }, userId: string) {
  // `reply.log` is a separate property: it writes the "request completed" line.
  reply.log = req.log = req.log.child({ userId });
}
