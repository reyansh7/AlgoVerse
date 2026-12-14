# Security

## Supported versions

| Version | Security fixes |
|---|---|
| 0.2.x | yes |
| older | no |

## Reporting a vulnerability

Report it privately: use **Report a vulnerability** on the repository's Security tab, or, if that is
not offered, contact the maintainer through their GitHub profile. Do not open a public issue for an
unfixed security bug.

## What Algoverse does and does not protect

**It is not a sandbox.** Algoverse compiles and runs your program on your machine, as you. A timeout,
a debugger and a subprocess do not contain it. Only trace code you would run anyway.

- The Studio hub listens on `127.0.0.1` only, checks `Host` and `Origin`, and requires a per-launch
  token. The browser is given a one-time code that it exchanges for the token.
- Nothing is sent off the machine. There is no account or telemetry.
- A recording holds the values your program held, including anything secret it read. So does an
  exported HTML file. Treat both like logs. Session files are under
  `%LOCALAPPDATA%\Algoverse\sessions` on Windows and `~/.local/share/algoverse` elsewhere.

## Known limitations on a machine shared with other users

- The exchange of a one-time code is tied to the connecting user on Linux only. On Windows and macOS
  another local user who obtained a code within its 60 seconds could use it, and it yields the
  session token.
- The experimental JavaScript and TypeScript tracers start Node with its inspector on a local port,
  and the experimental Go tracer starts Delve on one. Neither port is authenticated, so another local
  user could attach during a run and execute code as you.
- The legacy `algoverse-viewer` server accepts a recording from any local process without a token.
  Nothing in `algoverse run` or `@trace` starts it.
- The Studio address, token included, is printed on stderr; a CI log or a screen recording would
  capture it. It works only on the same machine while the hub runs.

## Trust in a recording

A traced C or C++ program writes to the same stream the debugger reports on. A program written to
imitate debugger messages could put values into its own recording that it never had.
