import { existsSync } from "node:fs";
import { z } from "zod";
import { METER_DEFAULTS } from "./live/meter.js";

// All environment variables the API reads, validated once at startup.
// Documented in apps/api/.env.example. Secrets live only here (never in apps/web).

const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().min(1).default("127.0.0.1"),
    PORT: z.coerce.number({ error: "must be a number" }).int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

    /** Origin of the web app, for CORS and cookies. */
    WEB_ORIGIN: z
      .url()
      .default("http://localhost:5173")
      .transform((v, ctx) => {
        // Browsers send `Origin` without a path or trailing slash, and it is compared as a string.
        const u = new URL(v);
        if (u.pathname !== "/" || u.search || u.hash) {
          ctx.addIssue({ code: "custom", message: "must be an origin only (scheme://host[:port]), no path, query or fragment" });
          return z.NEVER;
        }
        return u.origin;
      }),

    /**
     * Apply pending migrations at boot, also on Postgres. For hosts without a pre-deploy step (Render free
     * plan). Safe with several instances: the runner takes an advisory lock. Off by default so a deploy
     * never changes the schema by surprise.
     */
    MIGRATE_ON_START: bool.default(false),

    /** Set to true behind a reverse proxy (Render, Vercel rewrite) so the client address and protocol are read from X-Forwarded-*. */
    TRUST_PROXY: bool.default(false),

    /** Signs session cookies. Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" */
    SESSION_SECRET: z.string({ error: "is required" }).min(32, "must be at least 32 characters"),

    /** Postgres (Supabase) connection string. Empty in development = local PGlite in DATA_DIR. */
    DATABASE_URL: z.url().optional(),
    DATA_DIR: z.string().min(1).default(".data"),

    /** "anthropic" needs ANTHROPIC_API_KEY (without it AI is off). "fake" answers with sample text, no key or network. */
    LLM_PROVIDER: z.enum(["anthropic", "fake"]).default("anthropic"),
    /** Claude API. Needed from the AI service layer on (hints, translation, summary, improvements). */
    ANTHROPIC_API_KEY: z.string().startsWith("sk-ant-").optional(),
    LLM_FAST_MODEL: z.string().min(1).default("claude-haiku-5-5"),
    LLM_SMART_MODEL: z.string().min(1).default("claude-sonnet-5-5"),

    /** Speech-to-text provider (D-03). "fake" replays a fixed transcript (tests and demo mode). */
    STT_PROVIDER: z
      .string()
      .transform((v) => v.trim().toLowerCase())
      .pipe(z.enum(["fake", "elevenlabs"], { error: 'must be "fake" or "elevenlabs"' }))
      .default("fake"),
    STT_API_KEY: z.string().min(1).optional(),
    /** ElevenLabs model. Only `scribe_v3_live` can tell voices apart (STT_DIARIZE). */
    STT_MODEL: z.enum(["scribe_v2_realtime", "scribe_v3_live"]).default("scribe_v2_realtime"),
    /** Tell the voices apart on the "others" channel (Participant 1, Participant 2...). Needs STT_MODEL=scribe_v3_live. */
    STT_DIARIZE: bool.default(false),

    /** How long a live meeting may stay without a socket before it is ended on its own (time to reconnect). */
    LIVE_GRACE_SECONDS: z.coerce.number().int().min(5).max(3600).default(120),

    /** Feature flags (MVP section 18). */
    FEATURE_AUTO_STUTTER_DETECTOR: bool.default(true),
    FEATURE_TRANSLATE_DIRECTION_SELECTOR: bool.default(true),
    FEATURE_DEMO_MODE: bool.default(false),
    /** Live translation during the meeting. Off by default: it calls the model while people talk, which costs. */
    FEATURE_LIVE_TRANSLATION: bool.default(false),

    /** Limits on live translation, per meeting (live/meter.ts). Over the first two, only whole sentences are translated. */
    TRANSLATION_MAX_CALLS_PER_MIN: z.coerce.number().int().min(1).default(METER_DEFAULTS.callsPerMin),
    TRANSLATION_MAX_CALLS_PER_MEETING: z.coerce.number().int().min(1).default(METER_DEFAULTS.callsPerMeeting),
    /** Minutes with translation on. Over it, translation switches off for the rest of the meeting. */
    TRANSLATION_MAX_MINUTES: z.coerce.number().int().min(1).default(METER_DEFAULTS.maxMinutes),
  })
  .superRefine((env, ctx) => {
    if (env.STT_PROVIDER === "elevenlabs" && !env.STT_API_KEY) {
      ctx.addIssue({ code: "custom", path: ["STT_API_KEY"], message: 'is required when STT_PROVIDER is "elevenlabs"' });
    }
    if (env.STT_PROVIDER === "elevenlabs" && env.STT_DIARIZE && env.STT_MODEL !== "scribe_v3_live") {
      ctx.addIssue({
        code: "custom",
        path: ["STT_DIARIZE"],
        message: 'needs STT_MODEL="scribe_v3_live" (older models cannot tell voices apart)',
      });
    }
    if (env.NODE_ENV === "production" && !env.DATABASE_URL) {
      ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "is required in production" });
    }
  });

export type Config = z.infer<typeof schema>;

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(
      [
        "Invalid environment configuration:",
        ...problems.map((p) => `  - ${p}`),
        "",
        "Copy apps/api/.env.example to apps/api/.env and fill in the values.",
      ].join("\n"),
    );
    this.name = "ConfigError";
  }
}

/** Validates an env object. Empty strings count as "not set", so `KEY=` in .env falls back to the default. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    // Messages name the variable only, never its value.
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  return Object.freeze(result.data);
}

/** Loads `.env` from the working directory (if present) into process.env, then validates. */
export function loadConfig(envFile = ".env"): Config {
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return parseConfig(process.env);
}
