// Database schema (MVP section 9). Sign-in is email + password (or Google), email unique across the
// product; each signup gets its own workspace, hence the companies table.
// Every table carries user_id directly or through its meeting.
//
// Changing this file: run `npm run db:generate -w @ignis/api -- --name <what_changed>`
// and write the matching .down.sql next to the generated migration.

import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- enums ----------

export const meetingStatus = pgEnum("meeting_status", ["live", "processing", "ready", "failed"]);
export const speaker = pgEnum("speaker", ["me", "others"]);
export const lang = pgEnum("lang", ["en", "pt"]);
export const hintTrigger = pgEnum("hint_trigger", ["auto", "manual"]);
/** D-02: others → user's native language (default), or the user's own speech → meeting language. */
export const translationDirection = pgEnum("translation_direction", ["others_to_native", "me_to_meeting"]);
/** RF-06 dimensions. "strength" is the positive item every analysis must include. */
export const improvementDimension = pgEnum("improvement_dimension", [
  "grammar",
  "fillers",
  "hesitations",
  "vocabulary",
  "pace",
  "strength",
]);
/** What a usage row paid for: speech-to-text or the language model. */
export const usageKind = pgEnum("usage_kind", ["stt", "llm"]);
export const exerciseType = pgEnum("exercise_type", ["rewrite", "fill_blank", "repeat"]);

// ---------- workspace ----------

export const companies = pgTable("companies", {
  id: id(),
  /** Company address typed at sign-in (e.g. "acme" for acme.ignistalks.com). */
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    /** Stored lowercased. Unique across the whole product: sign-in is by email + password. */
    email: text("email").notNull(),
    name: text("name"),
    /** scrypt hash (see auth/password.ts). Null for accounts that only use Google. */
    passwordHash: text("password_hash"),
    /** Google account id ("sub" claim), set by Google sign-in. */
    googleSub: text("google_sub").unique(),
    isAdmin: boolean("is_admin").notNull().default(false),
    nativeLang: lang("native_lang").notNull().default("pt"),
    targetLang: lang("target_lang").notNull().default("en"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), check("users_email_lower", sql`${t.email} = lower(${t.email})`)],
);

// ---------- meetings ----------

export const meetings = pgTable(
  "meetings",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title"),
    status: meetingStatus("status").notNull().default("live"),
    meetingLang: lang("meeting_lang").notNull().default("en"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationS: integer("duration_s"),
    /** RF-10: capture never starts without consent, so this is required. */
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("meetings_user_started_idx").on(t.userId, t.startedAt.desc())],
);

const meetingRef = () =>
  uuid("meeting_id")
    .notNull()
    .references(() => meetings.id, { onDelete: "cascade" });

export const segments = pgTable(
  "segments",
  {
    id: id(),
    meetingId: meetingRef(),
    speaker: speaker("speaker").notNull(),
    /**
     * Which voice of the "others" channel said it (0, 1, 2...), in the order they were first heard in
     * the meeting. Null for "me" or when the voice is unknown. Without voice separation "others" is always 0.
     * Indexes are never reused: a new speech-service session may call a returning voice by a new number.
     */
    speakerIdx: smallint("speaker_idx"),
    text: text("text").notNull(),
    lang: lang("lang").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    isFinal: boolean("is_final").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("segments_meeting_start_idx").on(t.meetingId, t.startMs)],
);

/** One suggestion shown in a hint (RF-03). */
export type HintSuggestion = {
  suggestion: string;
  /** Short translation in the person's native language. Missing on rows written before `gloss` existed. */
  gloss?: string;
  /** Kept for the web app until it reads `gloss`; always equals `gloss`. */
  gloss_pt: string;
  confidence: number;
};

export const hints = pgTable(
  "hints",
  {
    id: id(),
    meetingId: meetingRef(),
    triggerType: hintTrigger("trigger_type").notNull(),
    /** Context sent to the model. Transcript text: never logged. */
    contextSnapshot: text("context_snapshot").notNull(),
    suggestionsJson: jsonb("suggestions_json").$type<HintSuggestion[]>().notNull(),
    /** Position in the meeting, for the detail timeline. */
    atMs: integer("at_ms").notNull(),
    shownAt: timestamp("shown_at", { withTimezone: true }).notNull().defaultNow(),
    accepted: boolean("accepted").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("hints_meeting_idx").on(t.meetingId)],
);

export const translations = pgTable(
  "translations",
  {
    id: id(),
    meetingId: meetingRef(),
    sourceSegmentId: uuid("source_segment_id").references(() => segments.id, { onDelete: "set null" }),
    sourceText: text("source_text").notNull(),
    translatedText: text("translated_text").notNull(),
    direction: translationDirection("direction").notNull(),
    atMs: integer("at_ms").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("translations_meeting_idx").on(t.meetingId)],
);

export const summaries = pgTable("summaries", {
  id: id(),
  /** One summary per meeting. The unique constraint doubles as the meeting_id index. */
  meetingId: meetingRef().unique(),
  executiveSummary: text("executive_summary").notNull(),
  topicsJson: jsonb("topics_json").$type<string[]>().notNull(),
  decisionsJson: jsonb("decisions_json").$type<string[]>().notNull(),
  nextStepsJson: jsonb("next_steps_json").$type<string[]>().notNull(),
  createdAt: createdAt(),
});

export const improvements = pgTable(
  "improvements",
  {
    id: id(),
    meetingId: meetingRef(),
    dimension: improvementDimension("dimension").notNull(),
    /** Finer label inside the dimension, e.g. "verb_tense", "false_friend". Optional. */
    category: text("category"),
    whatYouSaid: text("what_you_said").notNull(),
    /** Empty for "strength" items. */
    betterVersion: text("better_version"),
    explanation: text("explanation").notNull(),
    /** 1 = most important. */
    priority: smallint("priority").notNull(),
    markedForTraining: boolean("marked_for_training").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("improvements_meeting_idx").on(t.meetingId), check("improvements_priority_range", sql`${t.priority} between 1 and 5`)],
);

/**
 * What a meeting used of the paid services (#95, and the base for #58). Rows are increments: a meeting has
 * several, and its total is their sum. Counts only, never text.
 */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: id(),
    meetingId: meetingRef(),
    kind: usageKind("kind").notNull(),
    /** What it was for, e.g. "translation". */
    feature: text("feature").notNull(),
    /** Null when no call got far enough to say which model answered. */
    provider: text("provider"),
    model: text("model"),
    calls: integer("calls").notNull().default(0),
    /** Time the feature was on (translation), or audio sent (speech-to-text). */
    seconds: integer("seconds").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    /** A cancelled call does not say how much it had written, so this is a little under what is billed. */
    outputTokens: integer("output_tokens").notNull().default(0),
    /** Characters of confirmed speech that were translated. */
    chars: integer("chars").notNull().default(0),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("usage_events_meeting_idx").on(t.meetingId)],
);

// ---------- training and progress ----------

export const exercises = pgTable(
  "exercises",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sourceImprovementId: uuid("source_improvement_id").references(() => improvements.id, { onDelete: "set null" }),
    type: exerciseType("type").notNull(),
    prompt: text("prompt").notNull(),
    expected: text("expected").notNull(),
    userAnswer: text("user_answer"),
    feedback: text("feedback"),
    score: smallint("score"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("exercises_user_idx").on(t.userId), check("exercises_score_range", sql`${t.score} between 0 and 100`)],
);

/** Aggregate for the overview's recurring errors (RF-08, E6-2). */
export const errorStats = pgTable(
  "error_stats",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Normalized "said → better" pattern. */
    pattern: text("pattern").notNull(),
    category: text("category"),
    count: integer("count").notNull().default(1),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("error_stats_user_pattern_uq").on(t.userId, t.pattern)],
);

/**
 * Words the person needed in meetings ("My words" in the web app). Not in MVP section 9:
 * added because the web app already shows them. Fed by accepted hints.
 * stage: 0 new · 1 hint shown · 2 used with help · 3 recalled in practice · 4 used on their own.
 */
export const words = pgTable(
  "words",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Word or expression in the meeting language, lowercased. */
    word: text("word").notNull(),
    /** What the person reached for in their native language. */
    native: text("native").notNull(),
    stage: smallint("stage").notNull().default(0),
    timesNeeded: integer("times_needed").notNull().default(1),
    lastNeededAt: timestamp("last_needed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("words_user_word_uq").on(t.userId, t.word), check("words_stage_range", sql`${t.stage} between 0 and 4`)],
);
