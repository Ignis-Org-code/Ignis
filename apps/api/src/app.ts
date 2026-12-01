import Fastify, { type FastifyServerOptions } from "fastify";

/**
 * Builds the API without starting it, so tests can call routes with `app.inject()`.
 * Routes are registered here as each issue lands (auth, meetings, insights…).
 */
export function buildApp(opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  app.get("/health", async () => ({ status: "ok" }));

  return app;
}
