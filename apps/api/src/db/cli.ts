// Database commands. Run from apps/api (npm scripts do this):
//   npm run db:migrate  -w @ignis/api          apply pending migrations
//   npm run db:rollback -w @ignis/api [-- N]    roll back the last N (default 1)
//   npm run db:status   -w @ignis/api          list migrations and whether they are applied
//   npm run db:seed     -w @ignis/api          insert sample data (skips if present)
//   npm run db:reset    -w @ignis/api          roll back everything, migrate, seed
//
// With PGlite (no DATABASE_URL), stop `npm run dev` first: only one process can open the local database.

import { openDbFromConfig } from "./client.js";
import { migrateDown, migrateUp, migrationStatus, readMigrations } from "./migrate.js";
import { seedSampleData } from "./seed.js";
import { ConfigError, loadConfig } from "../config.js";

const [command = "status", arg] = process.argv.slice(2);

let config;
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
const where = handle.kind === "pglite" ? `PGlite (${config.DATA_DIR}/pglite)` : "Postgres (DATABASE_URL)";
const list = (tags: string[]) => (tags.length ? tags.map((t) => `  - ${t}`).join("\n") : "  (none)");

try {
  console.log(`Database: ${where}`);
  switch (command) {
    case "up":
      console.log(`Applied:\n${list(await migrateUp(handle.db))}`);
      break;
    case "down": {
      const steps = arg ? Number(arg) : 1;
      if (!Number.isInteger(steps) || steps < 1) throw new Error(`Invalid number of steps: ${arg}`);
      console.log(`Rolled back:\n${list(await migrateDown(handle.db, steps))}`);
      break;
    }
    case "status":
      for (const m of await migrationStatus(handle.db)) {
        console.log(`  [${m.applied ? "x" : " "}] ${m.tag}${m.reversible ? "" : "  (no down file)"}`);
      }
      break;
    case "seed":
      console.log((await seedSampleData(handle.db)) ? "Sample data inserted." : "Sample data already present, nothing to do.");
      break;
    case "reset":
      console.log(`Rolled back:\n${list(await migrateDown(handle.db, readMigrations().length))}`);
      console.log(`Applied:\n${list(await migrateUp(handle.db))}`);
      console.log((await seedSampleData(handle.db)) ? "Sample data inserted." : "Sample data already present.");
      break;
    default:
      throw new Error(`Unknown command "${command}". Use: up | down [N] | status | seed | reset`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await handle.close();
}
