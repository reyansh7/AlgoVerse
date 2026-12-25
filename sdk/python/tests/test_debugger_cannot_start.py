"""A debugger that cannot run the program says why, and the run fails."""
from __future__ import annotations

import json

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.gdbmi import trace_native

GDB = find_gdb()  # the one a run uses; the first on PATH may be too old to be used at all


@pytest.mark.skipif(not GDB, reason="needs gdb")
def test_a_program_gdb_cannot_load_is_a_failed_run_with_the_reason(tmp_path, capfd):
    source = tmp_path / "main.cpp"
    source.write_text("int main() { return 0; }\n", encoding="utf-8")
    binary = tmp_path / "broken.exe"
    binary.write_bytes(b"not an executable\n")
    out = tmp_path / "t.avtrace"
    assert GDB is not None
    rc = trace_native(gdb=GDB, binary=binary, source=source, argv=[], out=out, lang="cpp",
                      adapter="algoverse-cpp", runtime="test", catch_exceptions=True, std="c++17")
    said = capfd.readouterr().err
    assert rc != 0
    assert "could not run the program" in said
    assert "format" in said.lower()  # GDB's own reason, not only ours
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert not [e for e in events if e["k"] == "gap" and e["reason"] == "max_events"]
    assert "format" in " ".join(e["message"] for e in events if e["k"] == "diag").lower()
    assert events[-1]["outcome"] == "tracer_error" and events[-1]["complete"] is False
