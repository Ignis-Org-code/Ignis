import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "./config.js";

const secret = "x".repeat(32);

describe("parseConfig", () => {
  it("applies defaults when only the required values are set", () => {
    const config = parseConfig({ SESSION_SECRET: secret });
    expect(config).toMatchObject({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: 3000,
      WEB_ORIGIN: "http://localhost:5173",
      STT_PROVIDER: "fake",
      FEATURE_AUTO_STUTTER_DETECTOR: true,
      FEATURE_DEMO_MODE: false,
      FEATURE_LIVE_TRANSLATION: false,
      TRANSLATION_MAX_CALLS_PER_MIN: 90,
      TRANSLATION_MAX_CALLS_PER_MEETING: 5000,
      TRANSLATION_MAX_MINUTES: 240,
      LLM_PROVIDER: "anthropic",
    });
    expect(config.DATABASE_URL).toBeUndefined();
  });

  it("fails with a clear message when SESSION_SECRET is missing", () => {
    expect(() => parseConfig({})).toThrow(ConfigError);
    expect(() => parseConfig({})).toThrow(/SESSION_SECRET: is required/);
    expect(() => parseConfig({})).toThrow(/\.env\.example/);
  });

  it("treats empty values as not set", () => {
    expect(parseConfig({ SESSION_SECRET: secret, PORT: "", DATABASE_URL: "  " }).PORT).toBe(3000);
  });

  it("parses numbers and boolean flags", () => {
    const config = parseConfig({ SESSION_SECRET: secret, PORT: "8080", FEATURE_DEMO_MODE: "true", FEATURE_AUTO_STUTTER_DETECTOR: "0" });
    expect(config.PORT).toBe(8080);
    expect(config.FEATURE_DEMO_MODE).toBe(true);
    expect(config.FEATURE_AUTO_STUTTER_DETECTOR).toBe(false);
  });

  it("requires DATABASE_URL in production", () => {
    expect(() => parseConfig({ SESSION_SECRET: secret, NODE_ENV: "production" })).toThrow(/DATABASE_URL: is required in production/);
  });

  it("lists every problem at once and never echoes values", () => {
    const leaked = "sk-wrong-prefix-supersecret";
    try {
      parseConfig({ SESSION_SECRET: "short", PORT: "abc", ANTHROPIC_API_KEY: leaked });
      expect.unreachable();
    } catch (err) {
      const e = err as ConfigError;
      expect(e.problems.map((p) => p.split(":")[0])).toEqual(expect.arrayContaining(["SESSION_SECRET", "PORT", "ANTHROPIC_API_KEY"]));
      expect(e.message).not.toContain(leaked);
      expect(e.message).not.toContain("short");
    }
  });

  it("normalizes WEB_ORIGIN and refuses anything but an origin", () => {
    const origin = (v: string) => parseConfig({ SESSION_SECRET: secret, WEB_ORIGIN: v }).WEB_ORIGIN;
    expect(origin("https://app.example.com/")).toBe("https://app.example.com");
    expect(origin("https://App.Example.com")).toBe("https://app.example.com");
    expect(origin("http://localhost:5173")).toBe("http://localhost:5173");
    expect(() => origin("https://app.example.com/app")).toThrow(/WEB_ORIGIN: must be an origin only/);
    expect(() => origin("https://app.example.com/?x=1")).toThrow(/WEB_ORIGIN/);
  });

  it("MIGRATE_ON_START is off unless asked for", () => {
    expect(parseConfig({ SESSION_SECRET: secret }).MIGRATE_ON_START).toBe(false);
    expect(parseConfig({ SESSION_SECRET: secret, MIGRATE_ON_START: "true" }).MIGRATE_ON_START).toBe(true);
  });

  it("TRUST_PROXY is off unless asked for", () => {
    expect(parseConfig({ SESSION_SECRET: secret }).TRUST_PROXY).toBe(false);
    expect(parseConfig({ SESSION_SECRET: secret, TRUST_PROXY: "true" }).TRUST_PROXY).toBe(true);
  });

  it("keeps the older speech model and no voice separation by default", () => {
    expect(parseConfig({ SESSION_SECRET: secret })).toMatchObject({ STT_MODEL: "scribe_v2_realtime", STT_DIARIZE: false });
  });

  it("refuses to separate voices with a model that cannot", () => {
    const base = { SESSION_SECRET: secret, STT_PROVIDER: "elevenlabs", STT_API_KEY: "sk_x", STT_DIARIZE: "true" };
    expect(() => parseConfig(base)).toThrow(/STT_DIARIZE: needs STT_MODEL="scribe_v3_live"/);
    expect(parseConfig({ ...base, STT_MODEL: "scribe_v3_live" })).toMatchObject({ STT_DIARIZE: true });
    // the fake provider can always play two voices, for development without keys
    expect(parseConfig({ SESSION_SECRET: secret, STT_DIARIZE: "true" })).toMatchObject({ STT_PROVIDER: "fake", STT_DIARIZE: true });
  });
});
