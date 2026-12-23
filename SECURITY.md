# Security

## Supported versions

| Version | Security fixes |
|---|---|
| 0.2.x (currently the `0.2.0b2` beta) | yes |
| older | no |

This is a beta: it has not had an independent security review. The checks below describe what was
tested, not a guarantee.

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
- A recording also holds everything the program printed to stdout and stderr (up to 256 KiB per
  stream), and the exported HTML file does too. A secret the program prints is in the recording
  even if no variable ever held it. Studio shows that text as plain text, never as markup.
- Dependencies: the Python package has none at runtime. `npm audit` on Studio (the part bundled into
  the wheel) and on the repository's workspace tooling reported 0 vulnerabilities when this beta was
  prepared. Re-run it; advisories appear over time.

## Known limitations on a machine shared with other users

- The exchange of a one-time code is tied to the connecting user on Linux only. On Windows and macOS
  another local user who obtained a code within its 60 seconds could use it, and it yields the
  session token.
- The experimental JavaScript and TypeScript tracers start Node with its inspector on a local port,
  and the experimental Go tracer starts Delve on one. Neither port is authenticated, so another local
  user could attach during a run and execute code as you.
- The legacy `algoverse-viewer` server takes a recording only with its session token, which a file
  readable by your user alone holds.
  Nothing in `algoverse run` or `@trace` starts it.
- The Studio address, token included, is printed on stderr; a CI log or a screen recording would
  capture it. It works only on the same machine while the hub runs.

## The archived web app

The repository still contains the original Next.js web app, moved to
[`legacy/web-app`](legacy/web-app/README.md). When it was archived, its last pinned dependency set had
20 known advisories (2 critical, 9 high, 7 moderate, 2 low), and its lockfile was removed so they are
no longer committed. It is **not** in the wheel or sdist, nothing in `algoverse run` or Studio starts
it, and CI does not build it. It is unsupported: do not run it, and never expose it to a network.

## Trust in a recording

A traced program runs with your permissions, so a hostile one can interfere with its own tracer.
Treat the recording of code you do not trust as untrusted too. With a very old GDB (before 8), a C
or C++ program also shares the debugger's output stream and could imitate its messages.
