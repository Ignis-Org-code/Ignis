import type { FastifyRequest } from "fastify";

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
};
