import Fastify, { type FastifyServerOptions } from "fastify";
import { sql } from "drizzle-orm";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import type { Db } from "./db/client.js";
import { registerMeetings } from "./meetings/routes.js";
import { registerAuth, type AuthConfig } from "./auth/routes.js";

export type AppDeps = { db: Db; webOrigin: string; auth: AuthConfig };

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
  }
}

/**
 * Builds the API without starting it, so tests can call routes with `app.inject()`.
 * Routes are registered here as each issue lands (auth, meetings, insights…).
 */
export async function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);
  app.decorate("db", deps.db);
  await app.register(cors, { origin: deps.webOrigin, credentials: true });
  await app.register(cookie);
  registerAuth(app, deps.auth);
  registerMeetings(app);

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
