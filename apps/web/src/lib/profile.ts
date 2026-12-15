// The person's profile and language preferences (#70): name, native language (the interface's
// default) and target language (the meeting language the room picks first). PATCH /auth/me.
import type { Lang, Me, ProfilePatch } from "./api";

export type Session = {
  email: string;
  firstName: string;
  isAdmin: boolean;
  /** Full name as saved on the server, null when not given. Missing in sessions stored before #70. */
  name?: string | null;
  nativeLang?: Lang;
  targetLang?: Lang;
};

export const sessionFromMe = (me: Me): Session => ({
  email: me.email,
  firstName: me.name?.trim().split(/\s+/)[0] || me.email.split("@")[0] || "",
  isAdmin: me.isAdmin,
  name: me.name,
  nativeLang: me.nativeLang,
  targetLang: me.targetLang,
});

export type ProfileForm = { name: string; nativeLang: Lang; targetLang: Lang };
export type ProfileField = keyof ProfileForm;
/** Error keys in i18n, per field. */
export type ProfileErrors = Partial<Record<ProfileField, "profileNameTooLong" | "profileInvalid">>;

export const NAME_MAX = 120;
const LANGS: readonly string[] = ["en", "pt"];

export const formFromSession = (s: Session): ProfileForm => ({
  name: s.name ?? "",
  nativeLang: s.nativeLang ?? "pt",
  targetLang: s.targetLang ?? "en",
});

/** Checks the form the same way the API does, so most mistakes show before sending. */
export function validateProfile(f: ProfileForm): ProfileErrors {
  const e: ProfileErrors = {};
  if (f.name.trim().length > NAME_MAX) e.name = "profileNameTooLong";
  if (!LANGS.includes(f.nativeLang)) e.nativeLang = "profileInvalid";
  if (!LANGS.includes(f.targetLang)) e.targetLang = "profileInvalid";
  return e;
}

/** Only what changed. An empty name clears it (null). */
export function profilePatch(f: ProfileForm, before: ProfileForm): ProfilePatch {
  const p: ProfilePatch = {};
  const name = f.name.trim();
  if (name !== before.name.trim()) p.name = name || null;
  if (f.nativeLang !== before.nativeLang) p.nativeLang = f.nativeLang;
  if (f.targetLang !== before.targetLang) p.targetLang = f.targetLang;
  return p;
}

/** Turns the API's "field: message" issues into errors on the matching fields. */
export function errorsFromIssues(issues: string[]): ProfileErrors {
  const e: ProfileErrors = {};
  for (const issue of issues) {
    const field = issue.split(":")[0]?.trim();
    if (field === "name" || field === "nativeLang" || field === "targetLang") e[field] = "profileInvalid";
  }
  return e;
}
