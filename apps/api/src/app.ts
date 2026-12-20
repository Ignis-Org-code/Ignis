import Fastify, { type FastifyServerOptions } from "fastify";
import { sql } from "drizzle-orm";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import type { Db } from "./db/client.js";
import { createJobs, type Jobs } from "./ai/jobs.js";
import type { Llm } from "./llm/client.js";
import type { MeterLimits } from "./live/meter.js";
import { registerLive } from "./live/gateway.js";
import { createWsTokens, type WsTokens } from "./live/ws-token.js";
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
  /** Seconds a live meeting may stay without a socket before it is ended (LIVE_GRACE_SECONDS). Default 120. */
  liveGraceSeconds?: number;
  /** One-time socket tickets. Tests inject one with a fake clock. */
  wsTokens?: WsTokens;
  /** Limits on live translation, per meeting. Defaults in live/meter.ts. */
  translationLimits?: Partial<MeterLimits>;
  /** Ping interval of the live socket in ms (default 25 s). */
  pingMs?: number;
  features?: {
    autoStutterDetector?: boolean;
    demoMode?: boolean;
    /** Tell the voices on the "others" channel apart. */ diarization?: boolean;
    /** Live translation may be switched on in a meeting. */ liveTranslation?: boolean;
  };
};

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
    jobs: Jobs;
    wsTokens: WsTokens;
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
  app.decorate("wsTokens", deps.wsTokens ?? createWsTokens());
  registerMeetings(app);
  registerCapabilities(
    app,
    describeCapabilities({
      stt: deps.stt,
      llm: deps.llm ?? null,
      demoMode: deps.features?.demoMode ?? false,
      liveTranslation: deps.features?.liveTranslation ?? false,
      diarization: deps.features?.diarization ?? false,
    }),
  );
  await registerLive(app, {
    stt: deps.stt,
    webOrigin: deps.webOrigin,
    llm: deps.llm ?? null,
    autoStutter: deps.features?.autoStutterDetector ?? true,
    diarize: deps.features?.diarization ?? false,
    liveTranslation: deps.features?.liveTranslation ?? false,
    translationLimits: deps.translationLimits,
    tokens: app.wsTokens,
    pingMs: deps.pingMs,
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
