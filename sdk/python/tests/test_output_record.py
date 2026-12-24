"""The ``x-io`` record the recorder writes, pinned by cases Studio's reader also runs.

The schema leaves ``x-`` kinds free, so nothing else describes this record. See
``studio/src/outputRecord.test.ts``.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from algoverse.ir.output import OutputCapture

CASES = json.loads((Path(__file__).resolve().parents[3] / "packages" / "trace" / "fixtures" / "output-cases.json")
                   .read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_the_recorder_writes_the_shared_output_record(case: dict[str, Any]) -> None:
    capture = OutputCapture(cap=case["cap"])
    for stream, raw in case["feed"]:
        capture.feed(stream, bytes.fromhex(raw))
    written: list[tuple[str, dict[str, Any]]] = []
    capture.write_to(lambda kind, _provenance, fields: written.append((kind, fields)))
    assert [fields for kind, fields in written if kind == "x-io"] == case["fields"]
