"""The committed IR v1 schema is what its generator writes: an edit to one reaches the other."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

IR = Path(__file__).resolve().parents[3] / "docs" / "architecture" / "ir-v1"


def test_committed_schema_matches_its_generator(tmp_path):
    generator = shutil.copy(IR / "gen_schema.py", tmp_path)
    subprocess.run([sys.executable, "-I", str(generator)], cwd=tmp_path, check=True, timeout=60)
    built = json.loads((tmp_path / "avtrace-v1.schema.json").read_text(encoding="utf-8"))
    committed = json.loads((IR / "avtrace-v1.schema.json").read_text(encoding="utf-8"))
    assert built == committed, "run: cd docs/architecture/ir-v1 && python gen_schema.py"
