import { buildApp } from "./app.js";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { openDbFromConfig } from "./db/client.js";
import { createAnthropicLlm, preloadPrompts } from "./llm/client.js";
import { createDevLlm } from "./llm/dev.js";
import { createElevenLabsStt } from "./stt/elevenlabs.js";
import { createFakeStt } from "./stt/fake.js";
import { migrateUp } from "./db/migrate.js";
import { logSerializers } from "./logging.js";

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
    llm:
      config.LLM_PROVIDER === "fake"
        ? createDevLlm()
        : config.ANTHROPIC_API_KEY
          ? createAnthropicLlm({ apiKey: config.ANTHROPIC_API_KEY, fastModel: config.LLM_FAST_MODEL, smartModel: config.LLM_SMART_MODEL })
          : null,
    liveGraceSeconds: config.LIVE_GRACE_SECONDS,
    translationLimits: {
      callsPerMin: config.TRANSLATION_MAX_CALLS_PER_MIN,
      callsPerMeeting: config.TRANSLATION_MAX_CALLS_PER_MEETING,
      maxMinutes: config.TRANSLATION_MAX_MINUTES,
    },
    features: {
      autoStutterDetector: config.FEATURE_AUTO_STUTTER_DETECTOR,
      demoMode: config.FEATURE_DEMO_MODE,
      diarization: config.STT_DIARIZE,
      liveTranslation: config.FEATURE_LIVE_TRANSLATION,
    },
    stt:
      config.STT_PROVIDER === "elevenlabs"
        ? createElevenLabsStt({ apiKey: config.STT_API_KEY!, model: config.STT_MODEL })
        : createFakeStt(),
    auth: { sessionSecret: config.SESSION_SECRET, secureCookies: config.NODE_ENV === "production" },
  },
  {
    trustProxy: config.TRUST_PROXY,
    logger: {
      level: config.LOG_LEVEL,
      serializers: logSerializers,
      // Never log credentials or session cookies.
      redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
    },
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

if (config.LLM_PROVIDER === "fake") app.log.warn("LLM_PROVIDER=fake: hints, translations and summaries are sample text");
else if (!config.ANTHROPIC_API_KEY)
  app.log.warn("ANTHROPIC_API_KEY is not set: hints and translation are off and summaries will end as failed");
const recovered = await app.jobs.recover();
if (recovered) app.log.info({ recovered }, "re-queued meetings left in processing");

app.addHook("onClose", () => handle.close());

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
