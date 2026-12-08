import Fastify, { type FastifyServerOptions } from "fastify";
import { sql } from "drizzle-orm";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import type { Db } from "./db/client.js";
import { createJobs, type Jobs } from "./ai/jobs.js";
import type { Llm } from "./llm/client.js";
import { registerLive } from "./live/gateway.js";
import type { SttProvider } from "./stt/types.js";
import { registerMeetings } from "./meetings/routes.js";
import { describeCapabilities, registerCapabilities } from "./capabilities.js";
import { registerAuth, type AuthConfig } from "./auth/routes.js";

export type AppDeps = {
  db: Db;
  webOrigin: string;
  auth: AuthConfig;
  stt: SttProvider;
  /** Claude client. Null when no ANTHROPIC_API_KEY is set: hints are off and summaries end as "failed". */
  llm?: Llm | null;
  features?: { autoStutterDetector?: boolean; demoMode?: boolean };
};

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
    jobs: Jobs;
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
  app.decorate("jobs", createJobs({ db: deps.db, llm: deps.llm ?? null, log: app.log }));
  registerMeetings(app);
  registerCapabilities(app, describeCapabilities({ stt: deps.stt, llm: deps.llm ?? null, demoMode: deps.features?.demoMode ?? false }));
  await registerLive(app, {
    stt: deps.stt,
    webOrigin: deps.webOrigin,
    llm: deps.llm ?? null,
    autoStutter: deps.features?.autoStutterDetector ?? true,
    graceMs: (deps.liveGraceSeconds ?? 120) * 1000,
  });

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
