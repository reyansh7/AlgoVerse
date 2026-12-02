"""
Instrumentation overhead — what tracing actually costs.

Three configurations over the same corpus programs:

  ``bare``       the function called directly, no tracing at all
  ``settrace``   the existing sys.settrace session
  ``full``       settrace plus AST control-flow rewriting

The AST layer has two costs and they must not be conflated. Rewriting parses
and compiles the function once, which is pure setup; after that each run pays
only for the extra events. On programs this small the one-time cost dominates
a single run, so it is reported in its own column rather than being smeared
across the execution number and making control flow look expensive.

Trace size is reported alongside, because the cheapest way to make
instrumentation look fast is to emit fewer events, and the cheapest way to
make a trace look rich is to emit useless ones. Both are visible here.

Run:  python benchmarks/instrumentation.py
      npm run bench -- instrumentation
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sdk" / "python"))

from algoverse import InstrumentationSession, Trace  # noqa: E402
from algoverse.corpus import Program, programs  # noqa: E402
from algoverse.instrument.rewrite import rewrite_function  # noqa: E402

REPEATS = 5


def _time(fn, *args) -> float:
    """Best of N. Medians hide a GC pause; the minimum is the honest floor."""
    best = float("inf")
    for _ in range(REPEATS):
        start = time.perf_counter()
        fn(*args)
        best = min(best, time.perf_counter() - start)
    return best


def _bare(program: Program) -> float:
    return _time(program.fn, *program.args)


def _rewrite_cost(program: Program) -> float:
    """One-time AST parse + compile, paid once per function, not per run."""
    trace = Trace(program.name, metadata={"initial": dict(program.initial)}, version="0.3")
    return _time(lambda: rewrite_function(program.fn, trace))


def _traced(program: Program, *, control_flow: bool) -> tuple[float, int, int]:
    doc_holder: dict = {}

    def once() -> None:
        session = InstrumentationSession(
            algorithm=program.name,
            metadata={"initial": dict(program.initial)},
            compact=True,
            control_flow=control_flow,
        )
        session.run(program.fn, *program.args)
        doc_holder["doc"] = session.trace.to_dict()

    elapsed = _time(once)
    doc = doc_holder["doc"]
    events = len(doc["events"])
    size = len(json.dumps(doc, separators=(",", ":")))
    return elapsed, events, size


def _fmt_us(seconds: float) -> str:
    return f"{seconds * 1e6:,.0f}"


def _fmt_x(value: float) -> str:
    return f"{value:,.1f}x" if value < 1000 else f"{value:,.0f}x"


def main() -> int:
    rows = []
    for program in programs():
        bare = _bare(program)
        rewrite = _rewrite_cost(program)
        st_time, st_events, st_size = _traced(program, control_flow=False)
        cf_time, cf_events, cf_size = _traced(program, control_flow=True)
        # What the run itself costs once the function is already rewritten.
        cf_exec = max(cf_time - rewrite, 0.0)
        rows.append(
            {
                "name": program.name,
                "bare": bare,
                "rewrite": rewrite,
                "settrace": st_time,
                "exec": cf_exec,
                "st_events": st_events,
                "cf_events": cf_events,
                "cf_size": cf_size,
                "overhead": cf_exec / bare if bare > 0 else float("inf"),
                "marginal": cf_exec / st_time if st_time > 0 else float("inf"),
                "bytes_per_event": cf_size / cf_events if cf_events else 0.0,
                "events_per_sec": cf_events / cf_exec if cf_exec > 0 else 0.0,
            }
        )

    headers = [
        ("program", 16, "<"),
        ("bare us", 9, ">"),
        ("settrace", 9, ">"),
        ("exec us", 9, ">"),
        ("rewrite", 9, ">"),
        ("vs bare", 9, ">"),
        ("vs settrace", 12, ">"),
        ("events", 7, ">"),
        ("+cf", 6, ">"),
        ("bytes/ev", 9, ">"),
        ("ev/sec", 10, ">"),
    ]
    line = "  ".join(f"{h:{a}{w}}" for h, w, a in headers)
    print("instrumentation overhead")
    print()
    print(line)
    print("-" * len(line))

    for row in rows:
        cells = [
            (row["name"][:16], 16, "<"),
            (_fmt_us(row["bare"]), 9, ">"),
            (_fmt_us(row["settrace"]), 9, ">"),
            (_fmt_us(row["exec"]), 9, ">"),
            (_fmt_us(row["rewrite"]), 9, ">"),
            (_fmt_x(row["overhead"]), 9, ">"),
            (_fmt_x(row["marginal"]), 12, ">"),
            (str(row["cf_events"]), 7, ">"),
            (f"+{row['cf_events'] - row['st_events']}", 6, ">"),
            (f"{row['bytes_per_event']:,.0f}", 9, ">"),
            (f"{row['events_per_sec']:,.0f}", 10, ">"),
        ]
        print("  ".join(f"{c:{a}{w}}" for c, w, a in cells))

    n = len(rows)
    print("-" * len(line))
    print(
        f"{n} programs | "
        f"median slowdown vs bare {_fmt_x(sorted(r['overhead'] for r in rows)[n // 2])} | "
        f"median marginal cost of control flow "
        f"{_fmt_x(sorted(r['marginal'] for r in rows)[n // 2])} | "
        f"median rewrite {_fmt_us(sorted(r['rewrite'] for r in rows)[n // 2])} us | "
        f"median {sorted(r['bytes_per_event'] for r in rows)[n // 2]:,.0f} bytes/event"
    )
    print()
    print(
        "'exec us' excludes 'rewrite', which is paid once per function.\n"
        "'vs settrace' is the steady-state price of knowing which branch was taken;\n"
        "'+cf' is how many events that knowledge added."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
