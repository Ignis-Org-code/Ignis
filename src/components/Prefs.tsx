import { useApp } from "../lib/app-context";
import { Icon } from "./bits";

/** Theme switch + language picker, used in the top bar and under the sign-in card. */
export function Prefs({ withPrivacy = false }: { withPrivacy?: boolean }) {
  const { theme, toggleTheme, lang, setLang, t } = useApp();
  return (
    <div className="prefs">
      <button type="button" className="chip" onClick={toggleTheme} aria-pressed={theme === "light"}>
        {theme === "dark" ? Icon.sun : Icon.moon}
        {theme === "dark" ? t.lightMode : t.darkMode}
      </button>
      <label className="chip select-chip">
        <span className="sr-only">{t.language}</span>
        <select value={lang} onChange={(e) => setLang(e.target.value as "en" | "pt")}>
          <option value="en">English</option>
          <option value="pt">Português</option>
        </select>
      </label>
      {withPrivacy && (
        <a className="chip-link" href="#/privacy">
          {t.privacy}
        </a>
      )}
    </div>
  );
}
