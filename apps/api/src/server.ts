import { buildApp } from "./app.js";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { openDbFromConfig } from "./db/client.js";
import { migrateUp } from "./db/migrate.js";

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

const handle = await openDbFromConfig(config);

const app = await buildApp(
  {
    db: handle.db,
    webOrigin: config.WEB_ORIGIN,
    auth: { sessionSecret: config.SESSION_SECRET, secureCookies: config.NODE_ENV === "production" },
  },
  {
    logger: {
      level: config.LOG_LEVEL,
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
} else {
  app.log.info({ db: "postgres" }, "database ready");
}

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
