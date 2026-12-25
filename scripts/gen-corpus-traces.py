"""Record the validation corpus as Trace IR v0.3 documents.

Runs every program in ``algoverse.corpus`` through the ordinary
:class:`InstrumentationSession` — same settings for all of them, no
per-program handling — and writes the resulting traces to
``packages/trace/conformance/python/``.

Those files are then checked by ``npm run test:schemas``, which is the point:
it proves the traces real Python instrumentation produces are accepted by the
TypeScript validator and schema, not just by the Python side that wrote them.

Run:  python scripts/gen-corpus-traces.py
      python scripts/gen-corpus-traces.py --check   (fail if outputs differ)
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sdk" / "python"))

from algoverse import InstrumentationSession  # noqa: E402
from algoverse.corpus import Program, programs  # noqa: E402

OUT = ROOT / "packages" / "trace" / "conformance" / "python"


def record(program: Program) -> dict:
    session = InstrumentationSession(
        algorithm=program.name,
        metadata={"initial": dict(program.initial)},
        compact=True,
        control_flow=True,
    )
    result = session.run(program.fn, *program.args)
    if result != program.expect:
        raise SystemExit(
            f"{program.name}: instrumentation changed the result "
            f"({result!r} != {program.expect!r})"
        )
    if not session.control_flow.applied:
        raise SystemExit(
            f"{program.name}: control-flow rewrite declined "
            f"({session.control_flow.reason})"
        )
    document = session.trace.to_dict()
    # Wall-clock time differs on every recording, so --check could never match it.
    document.get("outcome", {}).pop("durationMs", None)
    return document


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="verify on-disk traces match a fresh recording instead of writing",
    )
    args = parser.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    drift: list[str] = []

    for program in programs():
        doc = record(program)
        text = json.dumps(doc, indent=2, sort_keys=True) + "\n"
        path = OUT / f"{program.name}.trace.json"
        rel = path.relative_to(ROOT)

        if args.check:
            if not path.exists():
                drift.append(f"{rel}: missing")
            elif path.read_text(encoding="utf-8") != text:
                drift.append(f"{rel}: differs from a fresh recording")
            continue

        path.write_text(text, encoding="utf-8")
        print(f"wrote {rel} ({len(doc['events'])} events, v{doc['version']})")

    if args.check:
        if drift:
            print("corpus traces are stale:", file=sys.stderr)
            for line in drift:
                print(f"  - {line}", file=sys.stderr)
            print("\nrun: python scripts/gen-corpus-traces.py", file=sys.stderr)
            return 1
        print(f"corpus traces up to date ({len(programs())} programs)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
