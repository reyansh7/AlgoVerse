# Hub HTTP/SSE API v1 (contract C3)

Implementation: `sdk/python/algoverse/runtime/hub.py` (stdlib only). Security
model: ADR-0004. Tests: `sdk/python/tests_gate/test_security_hub.py`,
`test_live_sse.py`, `test_m2_runtime.py`.

## Process and discovery

- Started on demand by `ensure_hub()` as an **owned child** of the first traced
  program (`python -m algoverse.runtime.hub --idle S --home DIR --ready-stdout`),
  bound to `127.0.0.1` on a random port. It prints one JSON ready line
  `{port, token, pid}` and writes `hub.json` (mode 0600) in the per-user data
  dir (`ALGOVERSE_HOME`, else `%LOCALAPPDATA%\Algoverse`, else XDG data).
- Idle shutdown after `ALGOVERSE_HUB_IDLE` seconds (default 600) without any
  request; removes its own `hub.json`. Producers keep it alive with
  `GET /v1/health` during long silent stretches.
- Token: 128-bit `secrets.token_urlsafe(16)`. The Studio receives it in the URL
  fragment (`#session=<id>&token=<t>`, never sent to the server in a URL), moves
  it to `sessionStorage` and strips it from the address bar.

## Request rules (all routes)

| Check | Failure |
|---|---|
| `Host` is `127.0.0.1:<port>` or `localhost:<port>` | 421 |
| `Origin`, if present, is the hub's own origin | 403 |
| `/v1/*`: `Sec-Fetch-Site: cross-site` | 403 |
| `/v1/*`: header `X-Algoverse-Token` equals the token (constant time) | 401 |
| `OPTIONS` | 405, never any CORS header |

## Routes

| Method | Path | Body / response |
|---|---|---|
| GET | `/v1/health` | `{"ok": true, "pid", "api": 1}` |
| GET | `/v1/sessions` | `{"sessions": [{id, entry, events, ended, created}]}` |
| POST | `/v1/sessions/{id}/events` | NDJSON IR v1 lines, contiguous `seq`. Duplicates (seq < next) are ignored (idempotent retry); a gap returns 409 `{expected, got}`. First line must be the session header with the same id. Limits: body 16 MB, session 512 MB. Response `{"next": n}`. |
| GET | `/v1/sessions/{id}/events` | full NDJSON so far (`application/x-ndjson`) |
| GET | `/v1/sessions/{id}/stream` | SSE: `id: <seq>` + `data: <line>` per event; `event: end` after `session.end`; keepalive comments; resumes after `Last-Event-ID` (or `?after=`). |
| GET | `/`, `/index.html`, `/assets/<name>`, `/favicon.svg` | prebuilt Studio from `algoverse/_studio/` only, with a strict CSP on HTML. Anything else: 404. No exec endpoints, no file reads outside `_studio`. |

Sessions are also persisted to `<data dir>/sessions/<id>.avtrace` (0600),
LRU-limited to 256 MB / 50 files.
