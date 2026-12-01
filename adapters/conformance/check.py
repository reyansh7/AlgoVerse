#!/usr/bin/env python3
"""Language-independent IR v1 adapter conformance checker (ADR-0017).

    python adapters/conformance/check.py --trace FILE --fixture add|exc|list_mut
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

PRODUCER_PROVENANCE = frozenset({"observed", "reconstructed", "annotated"})
FIXTURES = ("add", "exc", "list_mut")


def load_events(path: Path) -> list[dict[str, Any]]:
    text = path.read_bytes()
    if text.startswith(b"\x1f\x8b"):
        import gzip

        text = gzip.decompress(text)
    lines = text.decode("utf-8").splitlines()
    events: list[dict[str, Any]] = []
    for i, line in enumerate(lines, 1):
        if not line.strip():
            continue
        ev = json.loads(line)
        if not isinstance(ev, dict):
            raise ValueError(f"line {i} is not a JSON object")
        events.append(ev)
    return events


def _fn_name(ev: dict[str, Any]) -> str:
    fn = ev.get("fn")
    if isinstance(fn, dict):
        return str(fn.get("name") or "")
    return ""


def check_common(events: list[dict[str, Any]]) -> list[str]:
    errors: list[str] = []
    if not events:
        return ["error: empty recording"]
    header, tail = events[0], events[-1]
    if header.get("k") != "session":
        errors.append("error: first event must be session")
    if tail.get("k") != "session.end":
        errors.append("error: last event must be session.end")
    if header.get("schema") != "algoverse.ir":
        errors.append("error: session.schema must be algoverse.ir")
    if header.get("version") != "1.0":
        errors.append("error: session.version must be 1.0")
    producer = header.get("producer")
    if not isinstance(producer, dict):
        errors.append("error: session.producer is required")
    else:
        for key in ("lang", "adapter", "runtime"):
            if not producer.get(key):
                errors.append(f"error: session.producer.{key} is required")
        caps = producer.get("capabilities")
        if not isinstance(caps, list):
            errors.append("error: session.producer.capabilities must be a list")
    for i, ev in enumerate(events):
        if ev.get("seq") != i:
            errors.append(f"error: seq gap or disorder at index {i} (got {ev.get('seq')!r})")
            break
        if "k" not in ev:
            errors.append(f"error: event seq={i} missing k")
        prov = ev.get("p")
        if ev.get("k") == "session":
            # header may omit p; if present it must still be a producer provenance
            if prov is not None and prov not in PRODUCER_PROVENANCE:
                errors.append(f"error: session provenance {prov!r} is not a producer provenance")
            continue
        if prov not in PRODUCER_PROVENANCE:
            errors.append(
                f"error: event seq={i} k={ev.get('k')!r} uses provenance {prov!r} "
                "(producers must not emit inferred)"
            )
    if tail.get("k") == "session.end":
        if "outcome" not in tail:
            errors.append("error: session.end missing outcome")
        if tail.get("complete") is not True:
            errors.append("error: session.end.complete must be true for these fixtures")
    return errors


def check_add(events: list[dict[str, Any]]) -> list[str]:
    errors: list[str] = []
    enters = [ev for ev in events if ev.get("k") == "frame.enter" and _fn_name(ev) == "add"]
    if not enters:
        errors.append("error: add fixture requires a frame.enter for function add")
    exits = [
        ev
        for ev in events
        if ev.get("k") == "frame.exit" and ev.get("how") == "return"
        and isinstance(ev.get("v"), dict)
        and ev["v"].get("t") == "int"
        and ev["v"].get("v") == 42
    ]
    if not exits:
        errors.append("error: add fixture requires a frame.exit return of int 42")
    if events[-1].get("outcome") not in {"return", "exit"}:
        errors.append("error: add fixture session.end.outcome should be return or exit")
    return errors


def _gap_explains_exceptions(gaps: list[dict[str, Any]]) -> bool:
    for ev in gaps:
        blob = " ".join(str(ev.get(k) or "") for k in ("reason", "detail", "scope")).lower()
        if "exception" in blob:
            return True
    return False


def check_exc(events: list[dict[str, Any]]) -> list[str]:
    errors: list[str] = []
    raises = [ev for ev in events if ev.get("k") == "exc.raise"]
    handled = [ev for ev in events if ev.get("k") == "exc.handled"]
    gaps = [ev for ev in events if ev.get("k") == "gap"]
    if not raises and not _gap_explains_exceptions(gaps):
        errors.append(
            "error: exc fixture requires exc.raise, or a gap explaining why the adapter cannot observe a raise"
        )
    if not handled and not gaps:
        errors.append(
            "error: exc fixture requires exc.handled, or a gap explaining why the adapter cannot observe it"
        )
    return errors


def check_list_mut(events: list[dict[str, Any]]) -> list[str]:
    errors: list[str] = []
    news = [ev for ev in events if ev.get("k") == "obj.new"]
    muts = [ev for ev in events if ev.get("k") == "obj.mut"]
    gaps = [ev for ev in events if ev.get("k") == "gap"]
    if not news and not muts and not gaps:
        errors.append(
            "error: list_mut fixture requires obj.new or obj.mut, or a gap explaining why not"
        )
    return errors


CHECKERS = {"add": check_add, "exc": check_exc, "list_mut": check_list_mut}


def check(events: list[dict[str, Any]], fixture: str) -> list[str]:
    if fixture not in CHECKERS:
        return [f"error: unknown fixture {fixture!r}"]
    return check_common(events) + CHECKERS[fixture](events)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="IR v1 adapter conformance checker (ADR-0017)")
    ap.add_argument("--trace", type=Path, required=True)
    ap.add_argument("--fixture", required=True, choices=FIXTURES)
    args = ap.parse_args(argv)
    if not args.trace.is_file():
        print(f"error: trace not found: {args.trace}", file=sys.stderr)
        return 2
    try:
        events = load_events(args.trace)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"error: cannot read {args.trace}: {exc}", file=sys.stderr)
        return 2
    findings = check(events, args.fixture)
    for line in findings:
        print(line)
    if any(line.startswith("error:") for line in findings):
        return 1
    print(f"ok  fixture={args.fixture} events={len(events)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
