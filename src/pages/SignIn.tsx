import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { useApp, type Session } from "../lib/app-context";
import { findCompaniesByEmail, lookupCompany, requestCode, verifyCode } from "../lib/api";
import { go } from "../lib/router";
import { Wordmark } from "../components/bits";
import { Prefs } from "../components/Prefs";

type Company = { slug: string; name: string };
type Step = "company" | "email" | "code" | "find";

const RESEND_SECONDS = 30;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SignIn() {
  const { t, signIn } = useApp();
  const [step, setStep] = useState<Step>("company");
  const [company, setCompany] = useState<Company | null>(null);
  const [email, setEmail] = useState("");

  const stepIndex = step === "company" || step === "find" ? 1 : step === "email" ? 2 : 3;

  return (
    <div className="auth">
      <div className="auth-brand">
        <Wordmark full />
      </div>

      <section className="auth-card" aria-labelledby="auth-title">
        <div className="progress" role="img" aria-label={t.step(stepIndex)}>
          {[1, 2, 3].map((i) => (
            <span key={i} className={i < stepIndex ? "done" : i === stepIndex ? "now" : ""} />
          ))}
        </div>

        {step === "company" && (
          <CompanyStep
            onFound={(c) => {
              setCompany(c);
              setStep("email");
            }}
            onFind={() => setStep("find")}
          />
        )}
        {step === "find" && <FindStep onBack={() => setStep("company")} />}
        {step === "email" && company && (
          <EmailStep
            company={company}
            initial={email}
            onChange={() => setStep("company")}
            onSent={(e) => {
              setEmail(e);
              setStep("code");
            }}
          />
        )}
        {step === "code" && company && (
          <CodeStep
            company={company}
            email={email}
            onOtherEmail={() => setStep("email")}
            onVerified={(s) => {
              signIn(s);
              go("overview");
            }}
          />
        )}
      </section>

      <p className="demo-note">
        {t.agreeBefore}
        <a className="link-btn" href="#/privacy">
          {t.privacyAndTerms}
        </a>
        {t.agreeAfter}
      </p>
      <p className="demo-note">{t.demoHint}</p>
      <Prefs withPrivacy />
    </div>
  );
}

function CompanyStep({ onFound, onFind }: { onFound: (c: Company) => void; onFind: () => void }) {
  const { t } = useApp();
  const [slug, setSlug] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const s = slug.trim().toLowerCase();
    if (!s) return setError(t.companyRequired);
    if (!SLUG.test(s)) return setError(t.companyInvalid);
    setBusy(true);
    const found = await lookupCompany(s);
    setBusy(false);
    if (!found) return setError(t.companyNotFound);
    onFound(found);
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 id="auth-title">{t.signInCompanyTitle}</h1>
      <p className="muted">{t.signInCompanyHint}</p>
      <label className="field-label" htmlFor="company">
        {t.companyAddress}
      </label>
      <div className={`affix-input ${error ? "invalid" : ""}`}>
        <input
          id="company"
          autoFocus
          autoComplete="organization"
          autoCapitalize="none"
          spellCheck={false}
          value={slug}
          placeholder="acme"
          aria-invalid={!!error}
          aria-describedby={error ? "company-err" : undefined}
          onChange={(e) => {
            setSlug(e.target.value);
            setError("");
          }}
        />
        <span aria-hidden="true">.ignistalks.com</span>
      </div>
      {error && (
        <p id="company-err" className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn primary block" disabled={busy}>
        {busy ? "…" : t.continue}
      </button>
      <p className="small muted center">
        {t.noAddress}{" "}
        <button type="button" className="link-btn" onClick={onFind}>
          {t.findWithEmail}
        </button>
      </p>
    </form>
  );
}

function FindStep({ onBack }: { onBack: () => void }) {
  const { t } = useApp();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!EMAIL.test(email.trim())) return setError(t.emailInvalid);
    setBusy(true);
    await findCompaniesByEmail(email.trim());
    setBusy(false);
    setSent(true);
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 id="auth-title">{t.findTitle}</h1>
      <p className="muted">{t.findHint}</p>
      {sent ? (
        <p className="notice" role="status">
          {t.findSent(email.trim())}
        </p>
      ) : (
        <>
          <label className="field-label" htmlFor="find-email">
            {t.workEmail}
          </label>
          <input
            id="find-email"
            className={`input ${error ? "invalid" : ""}`}
            type="email"
            autoFocus
            autoComplete="email"
            value={email}
            aria-invalid={!!error}
            onChange={(e) => {
              setEmail(e.target.value);
              setError("");
            }}
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primary block" disabled={busy}>
            {busy ? t.sending : t.continue}
          </button>
        </>
      )}
      <p className="small center">
        <button type="button" className="link-btn" onClick={onBack}>
          {t.backToSignIn}
        </button>
      </p>
    </form>
  );
}

function EmailStep({
  company,
  initial,
  onChange,
  onSent,
}: {
  company: Company;
  initial: string;
  onChange: () => void;
  onSent: (email: string) => void;
}) {
  const { t } = useApp();
  const [email, setEmail] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ssoNote, setSsoNote] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = email.trim();
    if (!EMAIL.test(v)) return setError(t.emailInvalid);
    setBusy(true);
    await requestCode(company.slug, v);
    setBusy(false);
    onSent(v);
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 id="auth-title">{t.signInTo(company.name)}</h1>
      <p className="muted small">
        {company.slug}.ignistalks.com{" "}
        <button type="button" className="link-btn" onClick={onChange}>
          {t.change}
        </button>
      </p>
      <label className="field-label" htmlFor="email">
        {t.workEmail}
      </label>
      <input
        id="email"
        className={`input ${error ? "invalid" : ""}`}
        type="email"
        autoFocus
        autoComplete="email"
        placeholder={`ana@${company.slug}.com`}
        value={email}
        aria-invalid={!!error}
        aria-describedby={error ? "email-err" : undefined}
        onChange={(e) => {
          setEmail(e.target.value);
          setError("");
        }}
      />
      {error && (
        <p id="email-err" className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn primary block" disabled={busy}>
        {busy ? t.sending : t.emailMeCode}
      </button>
      <div className="divider">
        <span>{t.or}</span>
      </div>
      <button type="button" className="btn block" onClick={() => setSsoNote(true)}>
        {t.sso}
      </button>
      {ssoNote && (
        <p className="notice small" role="status">
          {t.ssoNotReady}
        </p>
      )}
    </form>
  );
}

function CodeStep({
  company,
  email,
  onOtherEmail,
  onVerified,
}: {
  company: Company;
  email: string;
  onOtherEmail: () => void;
  onVerified: (s: Session) => void;
}) {
  const { t } = useApp();
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(RESEND_SECONDS);
  const [resent, setResent] = useState(false);
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);

  useEffect(() => refs.current[0]?.focus(), []);

  async function check(all: string[]) {
    setBusy(true);
    const session = await verifyCode(company, email, all.join(""));
    setBusy(false);
    if (session) return onVerified(session);
    setError(true);
    setDigits(Array(6).fill(""));
  }

  // After a wrong code, put the cursor back in the first box once the boxes are cleared.
  useEffect(() => {
    if (error) refs.current[0]?.focus();
  }, [error]);

  function setAt(i: number, v: string) {
    const next = [...digits];
    next[i] = v;
    setDigits(next);
    setError(false);
    if (v && i < 5) refs.current[i + 1]?.focus();
    if (next.every(Boolean)) void check(next);
  }

  function onKey(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus();
    if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
    if (e.key === "ArrowRight" && i < 5) refs.current[i + 1]?.focus();
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const v = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!v) return;
    e.preventDefault();
    const next = Array.from({ length: 6 }, (_, i) => v[i] ?? "");
    setDigits(next);
    refs.current[Math.min(v.length, 5)]?.focus();
    if (next.every(Boolean)) void check(next);
  }

  async function resend() {
    await requestCode(company.slug, email);
    setLeft(RESEND_SECONDS);
    setResent(true);
  }

  const mmss = `0:${String(left).padStart(2, "0")}`;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (digits.every(Boolean)) void check(digits);
      }}
      noValidate
    >
      <h1 id="auth-title">{t.checkEmailTitle}</h1>
      <p className="muted">
        {t.sentCodeTo} <strong className="fg">{email}</strong>.
      </p>
      <fieldset className="otp-field">
        <legend className="field-label">{t.code}</legend>
        <div className={`otp ${error ? "invalid" : ""}`}>
          {digits.map((d, i) => (
            <input
              key={i}
              ref={(el) => {
                refs.current[i] = el;
              }}
              inputMode="numeric"
              autoComplete={i === 0 ? "one-time-code" : "off"}
              maxLength={1}
              aria-label={t.codeDigit(i + 1)}
              value={d}
              readOnly={busy}
              onChange={(e) => setAt(i, e.target.value.replace(/\D/g, "").slice(-1))}
              onKeyDown={(e) => onKey(i, e)}
              onPaste={onPaste}
            />
          ))}
        </div>
      </fieldset>
      <p className="small muted">{busy ? t.verifying : t.codeValid}</p>
      <div className="row-between small">
        {left > 0 ? (
          <span className="muted" aria-live="polite">
            {resent ? `${t.resent} ` : ""}
            {t.resendIn(mmss)}
          </span>
        ) : (
          <button type="button" className="link-btn" onClick={resend}>
            {t.resend}
          </button>
        )}
        <button type="button" className="link-btn" onClick={onOtherEmail}>
          {t.anotherEmail}
        </button>
      </div>
      {error && (
        <p className="error-box" role="alert">
          {t.codeWrong}
        </p>
      )}
    </form>
  );
}
