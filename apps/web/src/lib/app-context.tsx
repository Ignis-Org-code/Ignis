import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchMe, logout, type Me } from "./api";
import { sessionFromMe, type Session } from "./profile";
import { setUnauthorizedHandler } from "./http";
import { dictionaries, type Lang, type T } from "./i18n";

export type Theme = "dark" | "light";

export type { Session } from "./profile";

type AppState = {
  theme: Theme;
  toggleTheme: () => void;
  lang: Lang;
  setLang: (l: Lang) => void;
  t: T;
  session: Session | null;
  signIn: (s: Session) => void;
  /** The server sent fresh profile data (after saving the profile, or at start-up). */
  refreshSession: (me: Me) => void;
  signOut: () => Promise<void>;
  /** The cookie stopped working while the person was signed in (shown once on the sign-in screen). */
  sessionExpired: boolean;
  /** Meetings deleted in this browser. Preview only: the backend will simply stop returning them. */
  deletedMeetings: string[];
  markMeetingDeleted: (id: string) => void;
};

const Ctx = createContext<AppState | null>(null);

// Browser storage can be unavailable (private mode, sandboxed frames), so every access is guarded.
function load<V>(key: string, fallback: V): V {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as V) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

// The interface follows the person's native language until they pick one in the language selector.
const LANG_CHOSEN = "ignis.langChosen";

function initialLang(): Lang {
  const stored = load<Lang | null>("ignis.lang", null);
  if (load<boolean>(LANG_CHOSEN, false) && (stored === "en" || stored === "pt")) return stored;
  const native = load<Session | null>("ignis.session", null)?.nativeLang;
  if (native === "en" || native === "pt") return native;
  if (stored === "en" || stored === "pt") return stored;
  return navigator.language?.toLowerCase().startsWith("pt") ? "pt" : "en";
}

export function AppProvider({ children }: { children: ReactNode }) {
  // Dark is the default; light is opt-in.
  const [theme, setTheme] = useState<Theme>(() => load<Theme>("ignis.theme", "dark"));
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [session, setSession] = useState<Session | null>(() => load<Session | null>("ignis.session", null));

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save("ignis.theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
    save("ignis.lang", lang);
  }, [lang]);

  const [deletedMeetings, setDeleted] = useState<string[]>(() => load<string[]>("ignis.deletedMeetings", []));
  useEffect(() => save("ignis.deletedMeetings", deletedMeetings), [deletedMeetings]);
  const markMeetingDeleted = useCallback((id: string) => setDeleted((d) => (d.includes(id) ? d : [...d, id])), []);

  const toggleTheme = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  const setLang = useCallback((l: Lang) => {
    save(LANG_CHOSEN, true);
    setLangState(l);
  }, []);
  // No language picked by hand yet: follow the native language from the profile.
  const nativeLang = session?.nativeLang;
  useEffect(() => {
    if (nativeLang && !load<boolean>(LANG_CHOSEN, false)) setLangState(nativeLang);
  }, [nativeLang]);
  const [sessionExpired, setExpired] = useState(false);
  const signIn = useCallback((s: Session) => {
    setExpired(false);
    setSession(s);
    save("ignis.session", s);
  }, []);
  const refreshSession = useCallback((me: Me) => {
    const s = sessionFromMe(me);
    setSession(s);
    save("ignis.session", s);
  }, []);
  // Waits for the server so the cookie is really gone, but signs out here even if it cannot answer.
  const signOut = useCallback(async () => {
    try {
      await logout();
    } catch {
      /* the local state is cleared anyway */
    }
    setSession(null);
    save("ignis.session", null);
  }, []);

  // Any request that finds the session expired drops the person on the sign-in screen with a notice.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession(null);
      save("ignis.session", null);
      setExpired(true);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // The cookie is the truth: a stored session without a valid cookie is dropped at start-up.
  useEffect(() => {
    if (!load<Session | null>("ignis.session", null)) return;
    void fetchMe()
      .then((me) => {
        if (me) return refreshSession(me);
        setSession(null);
        save("ignis.session", null);
        setExpired(true);
      })
      .catch(() => {}); // API unreachable: keep the screen, requests will fail visibly
  }, [refreshSession]);

  const value = useMemo<AppState>(
    () => ({
      theme,
      toggleTheme,
      lang,
      setLang,
      t: dictionaries[lang],
      session,
      signIn,
      refreshSession,
      signOut,
      sessionExpired,
      deletedMeetings,
      markMeetingDeleted,
    }),
    [theme, toggleTheme, lang, setLang, session, signIn, refreshSession, signOut, sessionExpired, deletedMeetings, markMeetingDeleted],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside <AppProvider>");
  return v;
}

export function useLocaleDate() {
  const { lang } = useApp();
  return useCallback(
    (iso: string) =>
      new Intl.DateTimeFormat(lang === "pt" ? "pt-BR" : "en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso)),
    [lang],
  );
}
