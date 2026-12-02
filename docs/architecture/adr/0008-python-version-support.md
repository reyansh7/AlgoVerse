# ADR-0008: Supported Python versions

**Status:** Accepted (approved 2026-11-29: "Python 3.11 fallback using sys.settrace"). Not yet applied to `pyproject.toml`.

## Context

`sdk/python/pyproject.toml` declares `requires-python = ">=3.9"`. The Python
devguide (https://devguide.python.org/versions/, read 2026-11-29) lists:

| Version | Status | End of life |
|---|---|---|
| 3.9 | end-of-life | 2025-10-31 |
| 3.10 | end-of-life | 2026-10-01 |
| 3.11 | security | 2027-10 |
| 3.12 | security | 2028-10 |
| 3.13 | security | 2029-10 |
| 3.14 | bugfix | 2030-10 |
| 3.15 | bugfix (first release 2026-10-09) | 2031-10 |

`sys.monitoring` exists from 3.12 (ADR-0001). The development venv is CPython
3.13.11; CI uses 3.12 only (`.github/workflows/ci.yml:16-18`).

## Decision

- Support CPython **3.11-3.15**. 3.12+ use `sys.monitoring`; 3.11 uses the
  `settrace` backend.
- Drop 3.9 and 3.10 (both end-of-life per the devguide).
- CI matrix: 3.11, 3.12, 3.13, 3.14, 3.15 on Linux, Windows and macOS for the
  gate suites. Free-threaded builds are advisory until a decision is recorded.
- 3.11 support ends when 3.11 reaches end-of-life (2027-10).

## Consequences

- `requires-python = ">=3.11"` when the first IR v1 producer lands (M2/M3).
- Some 3.11 traces will be coarser; the IR header records backend capabilities.

## Alternatives

- 3.12+ only: simpler, but drops a still-supported version the user approved.
- Keep 3.9/3.10: both are end-of-life.
