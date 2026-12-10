// My account (#70): name, native language and the language of the person's meetings. PATCH /auth/me.
import { useState, type FormEvent } from "react";
import { useApp } from "../lib/app-context";
import { updateMe, type Lang } from "../lib/api";
import { ApiError, isUnreachable } from "../lib/http";
import {
  errorsFromIssues,
  formFromSession,
  NAME_MAX,
  profilePatch,
  validateProfile,
  type ProfileErrors,
  type ProfileForm,
} from "../lib/profile";
import { PageHead } from "../components/bits";

export function Account() {
  const { t, session, refreshSession } = useApp();
  const saved = formFromSession(session!);
  const [form, setForm] = useState<ProfileForm>(saved);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "unchanged" | "failed" | "unreachable">("idle");

  const set = <K extends keyof ProfileForm>(k: K, v: ProfileForm[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
    setStatus("idle");
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateProfile(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    const patch = profilePatch(form, saved);
    if (Object.keys(patch).length === 0) return setStatus("unchanged");
    setStatus("saving");
    try {
      const me = await updateMe(patch);
      refreshSession(me);
      setForm(formFromSession({ ...session!, name: me.name, nativeLang: me.nativeLang, targetLang: me.targetLang }));
      setStatus("saved");
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        const fieldErrors = errorsFromIssues(err.issues);
        setErrors(fieldErrors);
        setStatus(Object.keys(fieldErrors).length ? "idle" : "failed");
      } else setStatus(isUnreachable(err) ? "unreachable" : "failed");
    }
  }

  const field = (k: keyof ProfileForm) => ({
    "aria-invalid": !!errors[k],
    "aria-describedby": `${k}-hint${errors[k] ? ` ${k}-err` : ""}`,
    className: `input ${errors[k] ? "invalid" : ""}`,
  });
  const err = (k: keyof ProfileForm) =>
    errors[k] && (
      <p id={`${k}-err`} className="error" role="alert">
        {t[errors[k]!]}
      </p>
    );
  const langSelect = (k: "nativeLang" | "targetLang") => (
    <select id={k} {...field(k)} value={form[k]} onChange={(e) => set(k, e.target.value as Lang)}>
      <option value="en">{t.profileLangEn}</option>
      <option value="pt">{t.profileLangPt}</option>
    </select>
  );

  return (
    <>
      <PageHead title={t.navProfile} intro={t.profileIntro} />
      <section className="panel account" aria-label={t.navProfile}>
        <form onSubmit={submit} noValidate>
          <p className="field-label">{t.profileEmail}</p>
          <p className="muted">{session!.email}</p>

          <label className="field-label" htmlFor="name">
            {t.profileName}
          </label>
          <input
            id="name"
            autoComplete="name"
            maxLength={NAME_MAX + 20}
            {...field("name")}
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
          />
          <p id="name-hint" className="muted small">
            {t.profileNameHint}
          </p>
          {err("name")}

          <label className="field-label" htmlFor="nativeLang">
            {t.profileNativeLang}
          </label>
          {langSelect("nativeLang")}
          <p id="nativeLang-hint" className="muted small">
            {t.profileNativeHint}
          </p>
          {err("nativeLang")}

          <label className="field-label" htmlFor="targetLang">
            {t.profileTargetLang}
          </label>
          {langSelect("targetLang")}
          <p id="targetLang-hint" className="muted small">
            {t.profileTargetHint}
          </p>
          {err("targetLang")}

          <button className="btn primary small-btn account-save" disabled={status === "saving"}>
            {status === "saving" ? t.profileSaving : t.profileSave}
          </button>
          <p className="small" role="status" aria-live="polite">
            {status === "saved" ? t.profileSaved : status === "unchanged" ? t.profileNothingChanged : ""}
          </p>
          {(status === "failed" || status === "unreachable") && (
            <p className="error-box" role="alert">
              {status === "unreachable" ? t.serverUnreachable : t.profileSaveFailed}
            </p>
          )}
        </form>
      </section>
    </>
  );
}
