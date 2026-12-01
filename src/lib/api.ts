// Stand-in for the backend. Every function here is async and returns the same
// shape the real endpoints should, so swapping in fetch() calls later is local to this file.
import type { Session } from "./app-context";
import { meetingDetails, type MeetingDetail } from "./meeting-data";
import { think } from "./ignis";
import { costPeriod, meetingCosts, type MeetingCost } from "./cost-data";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Demo-only values. Remove when the auth endpoints exist. */
export const DEMO = { unknownCompany: "nope", code: "481920" };

export async function lookupCompany(slug: string): Promise<{ slug: string; name: string } | null> {
  await wait(350);
  if (slug === DEMO.unknownCompany) return null;
  const name = slug
    .split("-")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
  return { slug, name };
}

export async function requestCode(_company: string, _email: string): Promise<void> {
  await wait(450);
}

export async function verifyCode(company: { slug: string; name: string }, email: string, code: string): Promise<Session | null> {
  await wait(400);
  if (code !== DEMO.code) return null;
  const local = email.split("@")[0] ?? "";
  const first = local.split(/[._-]/)[0] ?? local;
  return {
    company: company.slug,
    companyName: company.name,
    email,
    firstName: first.charAt(0).toUpperCase() + first.slice(1),
    isAdmin: true, // sample user sees the Company menu group
  };
}

export async function findCompaniesByEmail(_email: string): Promise<void> {
  await wait(450);
}

/**
 * Permanently deletes one meeting: its transcript, hints, translations, summary, improvements and report (no audio is ever stored) (LGPD right to erasure).
 * Real endpoint: DELETE /api/meetings/:id. The preview only remembers the id in the browser.
 */
export async function deleteMeeting(_meetingId: string): Promise<void> {
  await wait(500);
}

/** GET /meetings/:id: transcript, hints, translations, summary and speech metrics. null when it does not exist. */
export async function getMeeting(id: string): Promise<MeetingDetail | null> {
  await wait(400);
  return meetingDetails[id] ?? null;
}

/** POST /meetings/:id/reprocess: re-queues a failed summary job. The meeting goes back to "processing". */
export async function reprocessMeeting(id: string): Promise<MeetingDetail | null> {
  await think("summary", wait(2400)); // the summary model runs: show Ignis thinking
  const m = meetingDetails[id];
  if (!m) return null;
  m.status = "processing";
  return { ...m };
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
