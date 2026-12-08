# Logging standard

Every service in this repo follows these rules. They apply to new code and to reviews: a change that
adds a route, a job or a socket event is not done until it logs the way this page says.

## Format

- One JSON line per event, on stdout (Render and any log tool read it as is). No `console.log` in the API
  outside CLI scripts; use `req.log` inside a request and `app.log` elsewhere.
- Fixed fields on every line: `time` (ISO), `level` (a word: `fatal|error|warn|info|debug`), `service`, `env`, `msg`.
- Request lines also carry `reqId`; once the user is known, `userId` too.
- `msg` is short and for humans. The **`event`** field is the stable name, `domain.action` in snake case:
  `auth.signup`, `auth.login_failed`, `meeting.created`, `live.rejected`, `http.error`, `server.started`.
  Alert and search on `event`, never on the text of `msg`.
- Data goes in fields (`meetingId`, `reason`, `ms`, `count`), not glued into the message.

## Levels

| level | use for |
|---|---|
| `fatal` | the process is about to exit (`server.listen_failed`, `process.uncaught_exception`) |
| `error` | something failed that we did not expect and a person should look at (5xx, a job that crashed) |
| `warn` | expected-but-notable: failed login, rejected socket, STT/LLM provider failing, unknown route |
| `info` | business events and lifecycle: signup, login, meeting created/ended, socket connected, boot |
| `debug` | detail for local diagnosis; off in production (`LOG_LEVEL=info`) |

## Request ids

Every response carries `x-request-id`; the same id is on every log line of that request (`reqId`) and in the
body of a 500 (`requestId`). A valid id sent by a proxy is kept, otherwise one is generated. When a user
reports a problem, ask for that id and search for it.

## Never log

- passwords, hashes, session cookies, `Authorization`, API keys, socket tickets, query strings (the URL is
  logged without `?...`: the live socket's ticket travels there);
- **meeting content**: transcript text, audio, hints, summaries. This product handles people's speech; a log
  is retained and indexed, a meeting can be deleted (LGPD), a log line cannot;
- email addresses and names. Use `userId`. For a failed login log the event, not who tried.

`redact` in `src/logging.ts` scrubs the obvious paths as a safety net. It is not a license to log the rest.

## What every change must cover

1. A new route logs its business outcome at `info` (`meeting.created`) and its refusals at `warn` with a `reason`.
2. A new background job logs start/finish/failure with the id it works on and `ms`.
3. A call to an outside provider (STT, LLM) logs failures at `warn` with a `code`, not the payload.
4. Unexpected errors are not caught just to be swallowed: let them reach the error handler, or log them with
   `err` at `error`.
5. A test asserts the line (see `src/logging.test.ts`) when the line matters for operating the service.

## Where things are

- `apps/api/src/logging.ts`: logger options, serializers, redaction, request id, error and 404 handlers, `bindUser`.
- `apps/api/src/server.ts`: boot summary (`server.started`), crash handlers, shutdown.
- Quiet by design: `GET /health` is not logged.
- `LOG_LEVEL` (default `info`) sets the verbosity. Locally, pipe through `npx pino-pretty` if you want it readable.
