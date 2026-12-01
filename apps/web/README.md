# Ignis web app

The web app for IgnisTalks: sign-in and the private progress pages (Overview, My words, Reports, Practice).
Dark by default with a light mode, in English and Portuguese. It runs on sample data until the backend is connected.

## Run it

From the repository root:

```bash
npm install
npm run dev:web
```

Open http://localhost:5173. In the preview, any company address works except `nope`, and the one-time code is `481920`.

## What's here

| Route                        | Screen                                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#/sign-in`                  | Company address → work email (or single sign-on) → 6-digit code. Includes "Find it with your email".                                                                                           |
| `#/overview`                 | This week: meetings, how words moved, words needed.                                                                                                                                            |
| `#/words`                    | Every word with its four-step meter, filterable by stage.                                                                                                                                      |
| `#/reports`, `#/reports/:id` | Report list and one report: next-time focus, what went well, sentences put right.                                                                                                              |
| `#/practice`                 | How practice works, with the desktop-app notice.                                                                                                                                               |
| `#/privacy`                  | Privacy notice and pilot terms (EN/PT). Open signed in or out; linked from sign-in and the menu. Fill the `PILOT` values in `src/lib/legal.ts` before the pilot — gaps show as "[to confirm]". |
| `#/costs`                    | Admins only. Cost per meeting (speech-to-text + AI) from the call log, with the estimate for a 30-minute meeting. Data from `getCosts` in `src/lib/api.ts`.                                    |
| Other menu items             | Placeholder page until each one is built. The Company group shows only for admins.                                                                                                             |

## Where to plug in the backend

- `src/lib/api.ts` holds the sign-in calls (`lookupCompany`, `requestCode`, `verifyCode`, `findCompaniesByEmail`). Replace the bodies with `fetch` calls; the shapes stay the same. Remove the `DEMO` values and the preview note in `SignIn.tsx` (`t.demoHint`) when the auth endpoints exist.
- `deleteMeeting` in `src/lib/api.ts` should call `DELETE /api/meetings/:id` and erase the meeting's transcript, hints, translations, summary, improvements and report (audio is never stored, D-05) (LGPD). The preview only remembers deleted ids in `localStorage` (`ignis.deletedMeetings`); drop that list in `app-context.tsx` once the API stops returning deleted meetings.
- `src/lib/sample-data.ts` holds the words, week and reports. Its types (`Word`, `Report`, `Correction`) are the expected API shapes.
- The session is kept in `localStorage` (`ignis.session`) for the preview. Real auth should use an HTTP-only cookie set by the backend.

## Structure

```
src/
  main.tsx, App.tsx        entry and routing (hash routes, works on any static host)
  styles.css               all styles; theme tokens at the top ([data-theme="dark" | "light"])
  lib/
    app-context.tsx        theme, language, session
    i18n.ts                English and Portuguese strings
    router.ts              tiny hash router
    api.ts                 backend stand-in
    sample-data.ts         sample data + types
  components/              Shell (top bar + menu), Prefs (theme/language), shared bits
  pages/                   SignIn, Overview, Words, Reports, Practice
```

No UI libraries; React 19 + Vite + TypeScript only.
