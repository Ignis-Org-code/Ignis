import { buildApp } from "./app.js";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { openDbFromConfig } from "./db/client.js";
import { createAnthropicLlm, preloadPrompts } from "./llm/client.js";
import { createElevenLabsStt } from "./stt/elevenlabs.js";
import { createFakeStt } from "./stt/fake.js";
import { migrateUp } from "./db/migrate.js";
import { buildLogger } from "./logging.js";

let config: Config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

preloadPrompts();

const handle = await openDbFromConfig(config);

const app = await buildApp(
  {
    db: handle.db,
    webOrigin: config.WEB_ORIGIN,
    llm: config.ANTHROPIC_API_KEY
      ? createAnthropicLlm({ apiKey: config.ANTHROPIC_API_KEY, fastModel: config.LLM_FAST_MODEL, smartModel: config.LLM_SMART_MODEL })
      : null,
    liveGraceSeconds: config.LIVE_GRACE_SECONDS,
    features: { autoStutterDetector: config.FEATURE_AUTO_STUTTER_DETECTOR, demoMode: config.FEATURE_DEMO_MODE },
    stt: config.STT_PROVIDER === "elevenlabs" ? createElevenLabsStt({ apiKey: config.STT_API_KEY! }) : createFakeStt(),
    auth: { sessionSecret: config.SESSION_SECRET, secureCookies: config.NODE_ENV === "production" },
  },
  {
    trustProxy: config.TRUST_PROXY,
    logger: buildLogger({ level: config.LOG_LEVEL, env: config.NODE_ENV }),
  },
);

// Local PGlite: keep the schema current on every start. Postgres/Supabase: migrations are an
// explicit step (`npm run db:migrate`), so a deploy never changes the schema by surprise.
if (handle.kind === "pglite") {
  const applied = await migrateUp(handle.db);
  app.log.info({ db: "pglite", dataDir: config.DATA_DIR, applied }, "database ready");
} else if (config.MIGRATE_ON_START) {
  const applied = await migrateUp(handle.db);
  app.log.info({ db: "postgres", applied }, "database ready (migrated at boot)");
} else {
  app.log.info({ db: "postgres" }, "database ready");
}

if (!config.ANTHROPIC_API_KEY) app.log.warn("ANTHROPIC_API_KEY is not set: hints are off and summaries will end as failed");
const recovered = await app.jobs.recover();
if (recovered) app.log.info({ recovered }, "re-queued meetings left in processing");

app.addHook("onClose", () => handle.close());

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.fatal({ event: "server.listen_failed", err }, "could not start listening");
  process.exit(1);
}

// What is running, without secrets: the first thing to read when something is off in production.
app.log.info(
  {
    event: "server.started",
    port: config.PORT,
    node: process.version,
    webOrigin: config.WEB_ORIGIN,
    trustProxy: config.TRUST_PROXY,
    stt: config.STT_PROVIDER,
    llm: Boolean(config.ANTHROPIC_API_KEY),
    migrateOnStart: config.MIGRATE_ON_START,
    demoMode: config.FEATURE_DEMO_MODE,
  },
  "server started",
);

// Crashes must leave a line in the log before the process goes away.
process.on("uncaughtException", (err) => {
  app.log.fatal({ event: "process.uncaught_exception", err }, "uncaught exception");
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  app.log.fatal({ event: "process.unhandled_rejection", err: reason instanceof Error ? reason : new Error(String(reason)) }, "unhandled rejection");
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.log.info({ event: "server.stopping", signal }, "shutting down");
    void app.close().then(() => process.exit(0));
  });
}
