import Fastify, { type FastifyServerOptions } from "fastify";
import { sql } from "drizzle-orm";
import type { Db } from "./db/client.js";

export type AppDeps = { db: Db };

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
  }
}

/**
 * Builds the API without starting it, so tests can call routes with `app.inject()`.
 * Routes are registered here as each issue lands (auth, meetings, insights…).
 */
export function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);
  app.decorate("db", deps.db);

  app.get("/health", async (_req, reply) => {
    try {
      await app.db.execute(sql`SELECT 1`);
      return { status: "ok", db: "ok" };
    } catch (err) {
      app.log.error({ err }, "health: database unreachable");
      return reply.code(503).send({ status: "error", db: "unreachable" });
    }
  });

  return app;
}
