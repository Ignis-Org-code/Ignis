import { defineConfig } from "drizzle-kit";

// Only used to generate SQL migrations from src/db/schema.ts (`npm run db:generate`).
// Migrations are applied by our own runner (src/db/migrate.ts), which also supports rollback.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./migrations",
});
