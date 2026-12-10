# Ignis web app

The web app for IgnisTalks: sign-in, the live meeting room and card, reports, and the private progress pages (Overview, My words, Practice).
Dark by default with a light mode, in English and Portuguese. It talks to the API in `apps/api`.

## Run it

From the repository root:

```bash
npm install
npm run dev        # API + web app
npm run dev:web    # web app only (the API must be running on :3000)
```

Open http://localhost:5173 and create an account. Vite forwards `/api` (HTTP and the live WebSocket) to the API on port 3000.

A new account sees empty states on Overview, My words and Practice. To see those pages with example data (for screenshots or a walkthrough), run `npm run dev:sample` instead.

## Environment variables

Only variables starting with `VITE_` reach the browser, so none of them may hold a secret.

| Variable           | Where                     | What                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_WS_URL`      | Production (Vercel)       | Address of the API's WebSocket, without the `/ws` path: for example `wss://ignis-4y54.onrender.com`. Vercel cannot forward a WebSocket, so the live socket goes straight to the API. Without it the socket uses this page's own `/api` (development). |
| `VITE_SAMPLE_DATA` | `npm run dev:sample` only | `1` shows the example data on Overview, My words and Practice.                                                                                                                                                                                        |

HTTP always goes to `/api` on the page's own address: `vercel.json` forwards it to the API, so the session cookie stays on the front's address. Before every socket connection, reconnects included, the app asks `POST /meetings/:id/ws-token` for a one-time ticket and opens `<VITE_WS_URL>/ws/meetings/:id?token=<ticket>` (#76). The API only accepts the socket from its `WEB_ORIGIN`, so Vercel preview URLs cannot run a live meeting.

## What's here

| Route                        | Screen                                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#/sign-in`                  | Email and password: sign in or create an account.                                                                                                                                              |
| `#/join`                     | Join a room: consent, tab audio, meeting language (defaults to the profile's), microphone. Warns first when the server has no transcription, suggestions or summary (`GET /capabilities`).     |
| `#/reports`, `#/reports/:id` | Meeting list (status, length, words suggested, times stuck) and one report: next-time focus, what went well, sentences put right, summary, hints, translations, transcript, delete.            |
| `#/profile`                  | My account: name, native language (the interface's language until one is picked in the top bar) and the language of the person's meetings. `PATCH /auth/me`.                                   |
| `#/overview`                 | This week: meetings, how words moved, words needed.                                                                                                                                            |
| `#/words`                    | Every word with its four-step meter, filterable by stage.                                                                                                                                      |
| `#/practice`                 | Quick practice.                                                                                                                                                                                |
| `#/privacy`                  | Privacy notice and pilot terms (EN/PT). Open signed in or out; linked from sign-in and the menu. Fill the `PILOT` values in `src/lib/legal.ts` before the pilot — gaps show as "[to confirm]". |
| `#/costs`                    | Admins only. Cost per meeting (speech-to-text + AI), with the estimate for a 30-minute meeting. Data from `getCosts` in `src/lib/api.ts`.                                                      |
| Other menu items             | Placeholder page until each one is built. The Company group shows only for admins.                                                                                                             |

During a meeting a card floats over the call (Chrome and Edge keep it on top of other windows). The suggested word is a button: click it, or press Alt+1, when you used it; Alt+2 and Alt+3 pick the smaller alternatives. The word goes away after 8 s or as soon as you speak again.

## What is still sample data (#69)

| Mock                                                                                 | Used by                                                     | Plan                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sample-data.ts` words and week, `meeting-data.ts` weekly stats and recurring errors | Overview, My words, Practice, through `src/lib/insights.ts` | Shown only with `npm run dev:sample`; a real account gets empty states. Swap the bodies in `insights.ts` for `GET /insights/overview`, `/insights/recurring` and the words endpoints (#35–#39). |
| `cost-data.ts`                                                                       | Costs (`getCosts` in `api.ts`)                              | `GET /admin/costs` (#42, with #58 logging the calls).                                                                                                                                           |
| `markForTraining` in `api.ts`                                                        | "Train this" on a report                                    | `POST /improvements/:id/train` (#37). Until then the toggle starts from `markedForTraining` sent by the API and only lasts until the page reloads.                                              |
| `metrics: null` in `getMeeting`                                                      | Speech panel on a report                                    | Mapped already; the panel shows as soon as the API computes them (#32).                                                                                                                         |
| `Placeholder`                                                                        | Menu items not built yet                                    | Stays until each page exists.                                                                                                                                                                   |
| Example data in general                                                              |                                                             | Kept only for tests, `dev:sample` and the demo mode (#41), which turns on the same flag.                                                                                                        |

Meetings, reports and deletion come from the API only: nothing about them is kept in the browser.

## Tests

`npm test` (from the root or this folder) runs Vitest; CI runs it on every pull request. Covered without a browser: the live client with a fake WebSocket, microphone and AudioContext (`live.test.ts`), the socket's reconnection and tickets, the API mapping (`api.test.ts`), the worklet's 48 kHz → 16 kHz resampling (`pcm-worklet.test.ts`), the profile form, the capability warnings and the live card's hint rules.

### Manual QA checklist

What needs a real browser and real devices. Run it in Chrome or Edge, and once in Firefox or Safari, before a demo.

**Microphone**

1. Open Join a room with the microphone never allowed. Start: the browser asks. Refuse: the room says the microphone is blocked and no meeting appears in Reports.
2. Allow it and start: the card shows "Listening" and your words appear under "Me" within a couple of seconds.
3. Unplug the headset mid-meeting: the room says the microphone stopped, with "Reopen microphone". Plug it back and click it: words come back without ending the meeting.
4. Mute the microphone at the system level for 30 s: the "No voice heard" notice appears and goes away when you speak.

**Tab audio**

1. Tick "Also capture the other people's audio" and start. In the picker choose a tab with sound and tick "Share tab audio": the other side's words appear under "Others".
2. Do the same without ticking "Share tab audio": the room says no audio came from the tab, with "Share the tab again".
3. Click "Stop sharing" in the browser's bar: the room says tab sharing stopped; "Share the tab again" brings it back.

**Card on top (Chrome/Edge)**

1. Starting a meeting opens the small card window. Switch to another app: the card stays on top.
2. Close the card window: it docks in the corner of the page. "Keep on top of other windows" opens it again.
3. Get stuck (or press "Get a hint", the bulb): the word shows on the card. Click it, or press Alt+1: it shows "used". It goes away after about 8 s, or when you speak again.
4. In Firefox or Safari the card stays docked in the page and says to use Chrome or Edge for on-top.

**Connection**

1. Turn the network off for 10 s mid-meeting: the card says "Connection lost. Reconnecting…"; turn it on and it goes back to "Listening" without losing the meeting.
2. In production (Vercel + Render), confirm the socket connects (DevTools → Network → WS shows `wss://…onrender.com/ws/meetings/…?token=…`), and sign up, sign in (Safari too), run a meeting and delete it.

**After the meeting**

1. End the meeting: you land on its report, which says the summary is being prepared and fills in by itself.
2. Move to another page while it finishes: a "Your meeting summary is ready." notice appears.

## Structure

```
src/
  main.tsx, App.tsx        entry and routing (hash routes, works on any static host)
  styles.css               all styles; theme tokens at the top ([data-theme="dark" | "light"])
  lib/
    app-context.tsx        theme, language, session
    i18n.ts                English and Portuguese strings
    router.ts              tiny hash router
    http.ts, api.ts        calls to the API and their mapping
    live.ts                live meeting: microphone, tab audio, socket, live state
    socket-link.ts         WebSocket that reconnects by itself
    live-hint.ts           which word the card shows and for how long
    capabilities.ts        what the server has switched on
    profile.ts             session and profile form
    insights.ts            Overview / words data (sample only in sample mode)
  components/              Shell (top bar + menu), LiveCard, Prefs (theme/language), shared bits
  pages/                   SignIn, Room, Reports, Meeting, Account, Overview, Words, Practice, Costs, Privacy
public/pcm-worklet.js      audio thread: any sample rate → 16 kHz PCM chunks
```

No UI libraries; React 19 + Vite + TypeScript only.
