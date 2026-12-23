"""``inspect`` and ``export`` fail on a recording that is not one; gaps alone are not a fault."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse import standalone

SDK = Path(__file__).resolve().parents[1]
SCHEMA = SDK.parents[1] / "docs" / "architecture" / "ir-v1" / "avtrace-v1.schema.json"

HEADER = {"seq": 0, "k": "session", "schema": "algoverse.ir", "version": "1.0", "session": "s" * 8,
          "created": "2026-01-01T00:00:00Z", "producer": {"lang": "python"}, "clock": {"unit": "ns"}}
SOURCE = {"seq": 1, "k": "source", "fid": 1, "path": "a.py", "sha256": "0", "lang": "python"}
LINE = {"seq": 2, "k": "line", "fr": 1, "loc": {"f": 1, "l": 1}}
END = {"seq": 3, "k": "session.end", "outcome": "return", "complete": True, "events": 4, "dropped": 0}


def _lines(*records) -> str:
    return "".join((r if isinstance(r, str) else json.dumps(r)) + "\n" for r in records)


BAD = {
    "invalid_json": '{"seq": 0, "k": "session",,\n{oops\n',
    "malformed_events": _lines(HEADER, SOURCE, "[1, 2]", {"seq": 9, "k": "teleport"}, {"seq": 3}, END),
    "unsupported_version": _lines({**HEADER, "version": "99.0"}, SOURCE, LINE, END),
    "truncated": _lines(HEADER, SOURCE)[:-1] + '\n{"seq": 2, "k": "li',
    "corrupted_meta": _lines({**HEADER, "session": 5, "created": [], "producer": "x"}, SOURCE, LINE, END),
    "missing_source_ref": _lines(HEADER, SOURCE, {**LINE, "loc": {"f": 99, "l": 1}}, END),
    "missing_field": _lines(HEADER, SOURCE, {"seq": 2, "k": "line", "fr": 1}, END),
}
GOOD = {
    "plain": _lines(HEADER, SOURCE, LINE, END),
    "with_gaps": _lines(HEADER, SOURCE, {**LINE, "loc": {"f": 2, "l": 1}},
                        {"seq": 3, "k": "gap", "reason": "max_events", "scope": "events"},
                        {**END, "seq": 4, "complete": False}),
}


def _cli(*args):
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "NO_COLOR": "1"}
    return subprocess.run([sys.executable, "-m", "algoverse", *args], env=env, capture_output=True, text=True,
                          timeout=120, stdin=subprocess.DEVNULL)


@pytest.mark.parametrize("name", sorted(BAD))
@pytest.mark.parametrize("flags", [[], ["--json"]], ids=["text", "json"])
def test_inspect_fails_on_an_invalid_recording(tmp_path, name, flags):
    path = tmp_path / f"{name}.avtrace"
    path.write_text(BAD[name], encoding="utf-8")
    done = _cli("inspect", *flags, str(path))
    assert done.returncode != 0, done.stdout
    assert "Traceback" not in done.stderr


@pytest.mark.parametrize("name", sorted(BAD))
def test_export_writes_nothing_for_an_invalid_recording(tmp_path, name):
    path = tmp_path / f"{name}.avtrace"
    path.write_text(BAD[name], encoding="utf-8")
    done = _cli("export", "--html", "-o", str(tmp_path / "out.html"), str(path))
    assert done.returncode != 0 and not (tmp_path / "out.html").exists(), done.stdout
    assert "Traceback" not in done.stderr


@pytest.mark.parametrize("name", sorted(GOOD))
def test_a_valid_recording_passes_with_or_without_gaps(tmp_path, name):
    path = tmp_path / f"{name}.avtrace"
    path.write_text(GOOD[name], encoding="utf-8")
    assert _cli("inspect", str(path)).returncode == 0


def test_a_partial_recording_is_exported_with_a_warning(tmp_path):
    path = tmp_path / "partial.avtrace"
    path.write_text(_lines(HEADER, SOURCE, LINE), encoding="utf-8")
    assert _cli("inspect", str(path)).returncode != 0
    done = _cli("export", "--html", "-o", str(tmp_path / "out.html"), str(path))
    if standalone.studio_available():
        assert done.returncode == 0 and "partial" in done.stderr


def test_what_the_tracer_records_is_valid(tmp_path):
    program = tmp_path / "p.py"
    program.write_text(
        "def f(n):\n    d = {}\n    d[n] = [n]\n    del d[n]\n    if n:\n        f(n - 1)\n\n"
        "def g():\n    yield 1\n\nf(3)\nlist(g())\ntry:\n    int('x')\nexcept ValueError:\n    pass\nprint('ok')\n1 / 0\n",
        encoding="utf-8")
    saved = tmp_path / "run.avtrace"
    _cli("run", "--no-open", "--save", str(saved), str(program))
    assert standalone.inspect_trace(saved)["problems"] == []


def test_the_field_table_is_the_schema():
    defs = json.loads(SCHEMA.read_text(encoding="utf-8"))
    found = {}

    def walk(node):
        if isinstance(node, dict):
            kind = node.get("properties", {}).get("k", {}).get("const")
            if kind:
                found[kind] = tuple(f for f in node["required"] if f not in ("seq", "k", "t", "p"))
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(defs)
    checked = {k: set(v) for k, v in standalone.RECORD_FIELDS.items()}
    schema = {k: set(v) for k, v in found.items()}
    assert checked.pop("session") <= schema.pop("session")
    assert checked == schema


FIXTURES = SDK.parents[1] / "packages" / "trace" / "fixtures"


def _shared(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", _shared("stream-cases.json"), ids=lambda c: c["name"])
def test_a_recording_is_valid_here_when_studio_reads_it(tmp_path, case):
    """The same cases are run by packages/trace/src/ir1/stream.parity.test.ts."""
    problems = standalone.inspect_trace(tmp_path / "x.avtrace", case["text"])["problems"]
    assert (not [p for p in problems if p != standalone.PARTIAL]) is case["valid"], problems


@pytest.mark.parametrize("case", _shared("worker-url-cases.json"), ids=lambda c: c["name"])
def test_the_worker_address_is_found_as_studio_finds_it(case):
    """The same cases are run by studio/src/exportHtmlRewrite.test.ts."""
    if case["out"] is None:
        with pytest.raises(standalone.TraceError):
            standalone.rewrite_worker_constructor(case["js"], "blob:x")
    else:
        assert standalone.rewrite_worker_constructor(case["js"], "blob:x") == case["out"]
