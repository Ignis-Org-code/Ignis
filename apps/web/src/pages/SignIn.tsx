import { useState, type FormEvent } from "react";
import { useApp } from "../lib/app-context";
import { login, signup } from "../lib/api";
import { ApiError, isUnreachable } from "../lib/http";
import { sessionFromMe } from "../lib/profile";
import { Icon, Wordmark } from "../components/bits";
import { Prefs } from "../components/Prefs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SignIn() {
  const { t, signIn, sessionExpired } = useApp();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const addr = email.trim();
    if (!EMAIL.test(addr)) return setError(t.emailInvalid);
    if (mode === "signup" && password.length < 8) return setError(t.authPasswordShort);
    setBusy(true);
    setError("");
    try {
      const me = mode === "login" ? await login(addr, password) : await signup(addr, password, name.trim() || undefined);
      signIn(sessionFromMe(me));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(
        err instanceof ApiError && err.status === 429
          ? t.authTooMany(err.retryAfterS)
          : isUnreachable(err)
            ? t.serverUnreachable
            : code === "invalid_credentials"
              ? t.authBadCredentials
              : code === "email_in_use"
                ? t.authEmailTaken
                : t.authGenericError,
      );
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-brand">
        <Wordmark full />
      </div>
      <section className="auth-card" aria-labelledby="auth-title">
        <form onSubmit={submit} noValidate>
          <h1 id="auth-title">{mode === "login" ? t.authSignInTitle : t.authSignUpTitle}</h1>
          {sessionExpired && (
            <p className="notice" role="status">
              {t.authSessionExpired}
            </p>
          )}

          {mode === "signup" && (
            <>
              <label className="field-label" htmlFor="name">
                {t.authName}
              </label>
              <input id="name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </>
          )}

          <label className="field-label" htmlFor="email">
            {t.workEmail}
          </label>
          <input
            id="email"
            className={`input ${error ? "invalid" : ""}`}
            type="email"
            autoFocus
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError("");
            }}
          />

          <label className="field-label" htmlFor="password">
            {t.authPassword}
          </label>
          <div className="password-field">
            <input
              id="password"
              className={`input ${error ? "invalid" : ""}`}
              type={showPassword ? "text" : "password"}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              aria-invalid={!!error}
              aria-describedby={error ? "auth-err" : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                setError("");
              }}
            />
            <button
              type="button"
              className="password-toggle"
              aria-controls="password"
              aria-label={showPassword ? t.authHidePassword : t.authShowPassword}
              title={showPassword ? t.authHidePassword : t.authShowPassword}
              onClick={() => setShowPassword((s) => !s)}
            >
              {showPassword ? Icon.eyeOff : Icon.eye}
            </button>
          </div>
          {error && (
            <p id="auth-err" className="error" role="alert">
              {error}
            </p>
          )}

          <button className="btn primary block" disabled={busy}>
            {busy ? t.sending : mode === "login" ? t.authSignIn : t.authCreateAccount}
          </button>
          <p className="muted small">
            {mode === "login" ? t.authNoAccount : t.authHaveAccount}{" "}
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setMode(mode === "login" ? "signup" : "login");
                setShowPassword(false);
                setError("");
              }}
            >
              {mode === "login" ? t.authCreateAccount : t.authSignIn}
            </button>
          </p>
        </form>
      </section>
      <Prefs />
    </div>
  );
}
