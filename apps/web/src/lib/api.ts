// Calls to the backend. Auth and meetings are real; costs and training are still stand-ins
// (async, same shape as the endpoints they will become), so swapping them in stays local to this file.
import { ApiError, http } from "./http";
import type { ImprovementItem, MeetingDetail, SpeechMetrics } from "./meeting-data";
import { costPeriod, meetingCosts, type MeetingCost } from "./cost-data";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Lang = "en" | "pt";
export type Me = { id: string; email: string; name: string | null; isAdmin: boolean; nativeLang: Lang; targetLang: Lang };
export type ProfilePatch = Partial<{ name: string | null; nativeLang: Lang; targetLang: Lang }>;

export const signup = (email: string, password: string, name?: string) =>
  http<{ user: Me }>("POST", "/auth/signup", { email, password, ...(name ? { name } : {}) }).then((r) => r.user);
export const login = (email: string, password: string) =>
  http<{ user: Me }>("POST", "/auth/login", { email, password }).then((r) => r.user);
export const logout = () => http<void>("POST", "/auth/logout");
/** The signed-in person, or null when the cookie is missing or expired. */
export const fetchMe = () =>
  http<{ user: Me }>("GET", "/auth/me")
    .then((r) => r.user)
    .catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    });

/** PATCH /auth/me: changes the name and language preferences. Only the fields sent change. */
export const updateMe = (patch: ProfilePatch) => http<{ user: Me }>("PATCH", "/auth/me", patch).then((r) => r.user);

/** Permanently deletes one meeting and everything that hangs from it (LGPD). DELETE /meetings/:id */
export const deleteMeeting = (id: string) => http<void>("DELETE", `/meetings/${id}`);

export type MeetingListItem = {
  id: string;
  status: "live" | "processing" | "ready" | "failed";
  startedAt: string;
  durationS: number | null;
  hintCount: number;
  /** Times the person got stuck (automatic hints). Missing from older API versions. */
  stutterCount?: number;
};
/** GET /meetings: the signed-in person's meetings, newest first (20 unless `limit` says otherwise, at most 100). */
export const listMeetings = (limit?: number) =>
  http<{ meetings: MeetingListItem[] }>("GET", limit ? `/meetings?limit=${limit}` : "/meetings").then((r) => r.meetings);

type ApiMeeting = {
  meeting: { id: string; status: MeetingDetail["status"] | "live"; startedAt: string; durationS: number | null };
  segments: { id: string; speaker: "me" | "others"; speakerKey?: string | null; text: string; startMs: number }[];
  hints: { atMs: number; triggerType: "auto" | "manual"; accepted: boolean; suggestionsJson: { suggestion: string; gloss_pt: string }[] }[];
  translations: {
    id: string;
    atMs: number;
    direction: "others_to_native" | "me_to_meeting";
    sourceSegmentId?: string | null;
    sourceText: string;
    translatedText: string;
  }[];
  summary: { executiveSummary: string; topicsJson: string[]; decisionsJson: string[]; nextStepsJson: string[] } | null;
  improvements: ImprovementItem[];
  /** Speech metrics (#32). null until the API computes them. */
  metrics?: unknown;
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Speech metrics as GET /meetings/:id sends them (#68), in the SpeechMetrics shape:
 * { minutesSpoken, wpm, wpmRange: [lo, hi], fillers: { count, examples } }. Anything missing or
 * malformed gives null, so the report hides the panel instead of showing made-up zeros. The hint
 * counts come from the meeting's own hints.
 */
export function mapMetrics(raw: unknown, hints: { triggerType: "auto" | "manual" }[]): SpeechMetrics | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const range = m.wpmRange;
  const fillers = m.fillers as { count?: unknown; examples?: unknown } | null | undefined;
  if (!isNum(m.minutesSpoken) || !isNum(m.wpm)) return null;
  if (!Array.isArray(range) || range.length !== 2 || !isNum(range[0]) || !isNum(range[1])) return null;
  if (!fillers || !isNum(fillers.count)) return null;
  const examples = Array.isArray(fillers.examples) ? fillers.examples.filter((e): e is string => typeof e === "string") : [];
  return {
    minutesSpoken: m.minutesSpoken,
    wpm: m.wpm,
    wpmRange: [range[0], range[1]],
    fillers: { count: fillers.count, examples },
    hints: {
      auto: hints.filter((h) => h.triggerType === "auto").length,
      manual: hints.filter((h) => h.triggerType === "manual").length,
    },
  };
}

/** GET /meetings/:id: transcript, hints, translations, summary and improvements. null when it does not exist. */
export async function getMeeting(id: string): Promise<MeetingDetail | null> {
  let r: ApiMeeting;
  try {
    r = await http<ApiMeeting>("GET", `/meetings/${id}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
  return {
    id: r.meeting.id,
    startedAt: r.meeting.startedAt,
    // "live" stays live: either the person is still in it, or the tab closed and the server will end it.
    status: r.meeting.status,
    durationMin: Math.max(1, Math.round((r.meeting.durationS ?? 0) / 60)),
    transcript: r.segments.map((s) => ({ id: s.id, speaker: s.speaker, speakerKey: s.speakerKey, text: s.text, startMs: s.startMs })),
    hints: r.hints.flatMap((h) =>
      h.suggestionsJson[0]
        ? [
            {
              atMs: h.atMs,
              suggestion: h.suggestionsJson[0].suggestion,
              gloss: h.suggestionsJson[0].gloss_pt,
              trigger: h.triggerType,
              accepted: h.accepted,
            },
          ]
        : [],
    ),
    translations: r.translations.map((t) => ({
      id: t.id,
      atMs: t.atMs,
      direction: t.direction === "others_to_native" ? "othersToNative" : "meToMeeting",
      segmentId: t.sourceSegmentId,
      sourceText: t.sourceText,
      translatedText: t.translatedText,
    })),
    summary: r.summary && {
      executive: r.summary.executiveSummary,
      topics: r.summary.topicsJson,
      decisions: r.summary.decisionsJson,
      nextSteps: r.summary.nextStepsJson,
    },
    metrics: mapMetrics(r.metrics, r.hints),
    improvements: r.improvements,
  };
}

/** POST /meetings/:id/end: ends a meeting that is still "live" (for example after a closed tab). */
export const endMeetingById = (id: string) => http<{ meeting: { status: string } }>("POST", `/meetings/${id}/end`);

/** POST /meetings/:id/reprocess: re-queues a failed summary. The meeting goes back to "processing". */
export async function reprocessMeeting(id: string): Promise<MeetingDetail | null> {
  await http("POST", `/meetings/${id}/reprocess`);
  return getMeeting(id);
}

/** POST /improvements/:id/train: sets marked_for_training (on) or clears it (off). */
export async function markForTraining(_improvementId: string, _on: boolean): Promise<void> {
  await wait(250);
}

/** GET /admin/costs?from&to: cost per meeting from the STT/LLM call log (admins only). */
export async function getCosts(): Promise<{ from: string; to: string; meetings: MeetingCost[] }> {
  await wait(400);
  return { ...costPeriod, meetings: meetingCosts };
}
