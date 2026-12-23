"""The HTML export classifies a recording the way Studio does (packages/trace classify.parity.test.ts)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from algoverse.standalone import classify_trace

CASES = Path(__file__).resolve().parents[3] / "packages" / "trace" / "fixtures" / "classify-cases.json"


@pytest.mark.parametrize("case", json.loads(CASES.read_text(encoding="utf-8")), ids=lambda c: c["name"])
def test_classification_matches_studio(case):
    assert classify_trace(case["text"])["kind"] == case["kind"]
