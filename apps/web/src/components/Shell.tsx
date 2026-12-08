import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApp } from "../lib/app-context";
import { dismissToast, useIgnis } from "../lib/ignis";
import { watcher } from "../lib/watch";
import { href } from "../lib/router";
import { Icon, Wordmark } from "./bits";
import { Prefs } from "./Prefs";
import { IgnisPresence } from "./IgnisPresence";
import { MeetingLayer } from "./LiveCard";

type Item = { path: string; label: string };

export function useNav() {
  const { t, session } = useApp();
  const groups: { title: string; note?: string; items: Item[] }[] = [
    {
      title: t.groupYou,
      items: [
        { path: "overview", label: t.navOverview },
        { path: "words", label: t.navWords },
        { path: "reports", label: t.navReports },
        { path: "practice", label: t.navPractice },
        { path: "profile", label: t.navProfile },
        { path: "transcripts", label: t.navTranscripts },
        { path: "voice", label: t.navVoice },
        { path: "calendar", label: t.navCalendar },
        { path: "data", label: t.navData },
      ],
    },
    {
      title: t.groupMeetings,
      items: [
        { path: "join", label: t.navJoinRoom },
        { path: "invite", label: t.navInviteGuest },
      ],
    },
  ];
  if (session?.isAdmin) {
    groups.push({
      title: t.groupCompany,
      note: t.companyAdminsOnly,
      items: [
        { path: "team", label: t.navTeam },
        { path: "members", label: t.navMembers },
        { path: "glossary", label: t.navGlossary },
        { path: "connections", label: t.navConnections },
        { path: "audit", label: t.navAudit },
        { path: "regions", label: t.navRegions },
        { path: "costs", label: t.navCosts },
        { path: "billing", label: t.navBilling },
      ],
    });
  }
  return groups;
}

export function Shell({ current, children }: { current: string; children: ReactNode }) {
  const { t, signOut, session } = useApp();
  const [open, setOpen] = useState(false);
  const groups = useNav();
  const drawerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const { toasts } = useIgnis();

  // While signed in, say so on any page when a finished meeting's summary is ready.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void watcher.start().then((s) => (cancelled ? s() : (stop = s)));
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  // Close on navigation, Escape, and return focus to the menu button.
  useEffect(() => setOpen(false), [current]);
  useEffect(() => {
    if (!open) return;
    drawerRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="shell">
      <a className="skip" href="#main">
        {t.skipToContent}
      </a>
      <header className="topbar">
        <button
          ref={toggleRef}
          type="button"
          className="icon-btn"
          aria-expanded={open}
          aria-controls="nav-drawer"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? Icon.close : Icon.menu}
          <span className="sr-only">{open ? t.closeMenu : t.menu}</span>
        </button>
        <a className="brand" href={href("overview")}>
          <Wordmark />
        </a>
        <div className="topbar-end">
          <Prefs />
        </div>
      </header>

      <div className={`scrim ${open ? "show" : ""}`} onClick={() => setOpen(false)} aria-hidden="true" />
      <nav id="nav-drawer" ref={drawerRef} className={`drawer ${open ? "open" : ""}`} aria-label={t.menu} inert={!open}>
        <div className="drawer-scroll">
          {groups.map((g) => (
            <div className="nav-group" key={g.title}>
              <p className="nav-title">
                {g.title}
                {g.note && <span>{g.note}</span>}
              </p>
              <ul>
                {g.items.map((it) => (
                  <li key={it.path}>
                    <a href={href(it.path)} aria-current={current === it.path ? "page" : undefined}>
                      {it.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="drawer-foot">
          {session && <p className="muted small">{session.email}</p>}
          <a className="link-btn" href={href("privacy")} aria-current={current === "privacy" ? "page" : undefined}>
            {t.privacy}
          </a>
          <button type="button" className="link-btn" onClick={signOut}>
            {t.signOut}
          </button>
        </div>
      </nav>

      <main id="main" className="main" tabIndex={-1}>
        {children}
      </main>

      <div className="toasts">
        {toasts.map((x) => (
          <Toast key={x.id} id={x.id} text={t[x.key]} href={x.href} />
        ))}
      </div>
      <IgnisPresence />
      <MeetingLayer />
    </div>
  );
}

/** A short notice on any page. Goes away by itself, or when dismissed. */
function Toast({ id, text, href: to }: { id: number; text: string; href?: string }) {
  const { t } = useApp();
  useEffect(() => {
    const timer = setTimeout(() => dismissToast(id), 12_000);
    return () => clearTimeout(timer);
  }, [id]);
  return (
    <p className="toast" role="status">
      <span>{text}</span>
      {to && (
        <a className="link-btn" href={to} onClick={() => dismissToast(id)}>
          {t.toastOpen}
        </a>
      )}
      <button type="button" className="link-btn" onClick={() => dismissToast(id)}>
        {t.dismiss}
      </button>
    </p>
  );
}
