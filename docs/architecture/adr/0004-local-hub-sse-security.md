# ADR-0004: Local hub, SSE transport and security model

**Status:** Accepted (approved 2026-11-29). Contract tests exist (`tests_gate/test_security_viewer.py`); implementation does not.

## Context

Existing viewer (`sdk/python/algoverse/viewer/service.py`), verified in M1 by
in-process tests on 127.0.0.1:

- `Access-Control-Allow-Origin: *` on JSON responses and preflight (`service.py:252, 280-285`).
- No token; no Host or Origin validation (requests with `Host: evil.example` and `Origin: https://evil.example` get 200).
- Spawned as a detached process with no owner or idle shutdown (`service.py:159-181`).
- Latest trace cached at a fixed path `%TEMP%\algoverse-latest-trace.json` (`service.py:58-63`).
- Duplicate `Content-Type` for text responses (`service.py:269-271`).
- Bind address is loopback by default (`service.py:165-174`, `viewer/__main__.py:19-23`): this part is correct.
- Separately: the bundled `viewer/dist/player.js` contains mojibake **baked into
  the build output** (escaped `\xE2\u20AC\xA6` where the source
  `packages/player-embed/src/player.js:868` has `…`). The audit's suspected
  cause (duplicate header) is therefore not the main cause; the build step is.

## Decision

1. **Process model.** During a traced run the SDK starts (or reuses) a
   per-user hub on `127.0.0.1` with a random port. The hub is owned: it exits
   after an idle timeout (default 10 min, configurable) and when its owner
   session ends with `open=False`. No detached orphan processes.
2. **Transport.** Producer to hub: batched HTTP POST of NDJSON. Hub to Studio:
   Server-Sent Events with `id:` = `seq`, so `Last-Event-ID` resumes after
   reconnect. Control (pause, seek) is plain `fetch` POST. WebSockets are not
   the default (would need a dependency or a hand-rolled RFC 6455).
3. **Auth.** 128-bit random token per hub, passed to the browser in the URL
   fragment and sent as a header; required on every API route. Never logged.
4. **Host/Origin.** Reject any `Host` other than `127.0.0.1:<port>` /
   `localhost:<port>` (DNS-rebinding defence). Reject any cross-origin
   `Origin` on every API route. No CORS headers at all.
5. **No execution endpoints.** The hub never runs code, never reads arbitrary
   paths, and serves only the bundled Studio and session data.
6. **Isolation and storage.** Sessions live under a per-user data dir with
   owner-only permissions; bounded total size with LRU eviction.
7. **Not a sandbox.** User code runs in the user's process with the user's
   rights. The docs say so.

## Consequences

- The 9 currently failing security contract tests become the acceptance test
  for the M2 hub (a new implementation, not a patch to `service.py`).
- `service.py` remains for the deprecated path until removal (ADR-0013).

## Alternatives

- WebSockets: bidirectional but unnecessary for a one-way stream.
- Long polling (today, `player.js` polls every 1.2 s): higher latency, no resume.
- Always-on daemon: more state to secure, harder cleanup.
