"""Stdin must reach the traced program, and unread C/C++ locals are not values."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_cc, find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.gdbmi import names_written

REPO = Path(__file__).resolve().parents[3]
LEGACY = Path(__file__).with_name("fixtures") / "legacy.cpp"
INPUT = "5 5 1\n2 1 2 4 3\n1 2 5 2\n3 5 3 4 1\n1 1 3 1\n2 3 4 5 2\n"
EXPECTED = "0 3 1 3 2"


def test_names_written_ignores_comparisons_and_sees_extractors():
    assert names_written("if (!(cin >> n >> q >> s)) return 0;") == {"n", "q", "s"}
    assert names_written("int n, q, s;") == set()
    assert names_written("if (n == 1 && q != s) return n;") == set()
    assert names_written("n = q + 1; ++s; i++;") == {"n", "s", "i"}
    assert names_written('if (scanf("%d %d %d", &n, &q, &s) != 3) return 2;') == {"n", "q", "s"}


def _cli(script: Path, *extra: str, stdin: str | None = None, timeout: float = 90) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(REPO / "sdk" / "python")
    return subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", *extra, str(script)],
        check=False,
        capture_output=True,
        text=True,
        input=stdin,
        timeout=timeout,
        cwd=str(script.parent),
        env=env,
    )


def _ints_named(trace: Path, name: str) -> list[object]:
    values: list[object] = []
    for line in trace.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        ev = json.loads(line)
        if ev.get("k") == "var.set" and ev.get("name") == name:
            values.append(ev.get("v"))
    return values


@pytest.mark.skipif(find_cxx() is None or find_gdb() is None, reason="g++ or gdb is not on PATH")
def test_cpp_input_file_and_pipe_reach_cin(tmp_path: Path):
    src = tmp_path / "read.cpp"
    src.write_text(
        "#include <iostream>\n"
        "int main() {\n"
        "  int n, q, s;\n"
        "  if (!(std::cin >> n >> q >> s)) return 2;\n"
        "  std::cout << n << ' ' << q << ' ' << s << '\\n';\n"
        "  return 0;\n"
        "}\n",
        encoding="utf-8",
    )
    data = tmp_path / "in.txt"
    data.write_bytes(b"5 5 1\n")
    rec = tmp_path / "read.avtrace"
    filed = _cli(src, "--input", str(data), "--save", str(rec))
    assert filed.returncode == 0, filed.stderr + filed.stdout
    assert "5 5 1" in filed.stdout
    assert data.read_bytes() == b"5 5 1\n"
    assert "Compiling C++" in filed.stderr
    assert "Execution completed." in filed.stderr
    assert "enter program input" not in filed.stderr
    values = _ints_named(rec, "n")
    assert {"t": "int", "v": 5} in values
    assert all(v == {"t": "none"} or v == {"t": "int", "v": 5} for v in values), values

    piped = _cli(src, stdin="5 5 1\n")
    assert piped.returncode == 0, piped.stderr + piped.stdout
    assert "5 5 1" in piped.stdout


@pytest.mark.skipif(find_cc() is None or find_gdb() is None, reason="gcc or gdb is not on PATH")
def test_c_input_file_reaches_scanf(tmp_path: Path):
    src = tmp_path / "read.c"
    src.write_text(
        "#include <stdio.h>\n"
        "int main(void) {\n"
        "  int n, q, s;\n"
        "  if (scanf(\"%d %d %d\", &n, &q, &s) != 3) return 2;\n"
        "  printf(\"%d %d %d\\n\", n, q, s);\n"
        "  return 0;\n"
        "}\n",
        encoding="utf-8",
    )
    data = tmp_path / "in.txt"
    data.write_text("5 5 1\n", encoding="ascii")
    proc = _cli(src, "--input", str(data))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "5 5 1" in proc.stdout


def test_python_pipe_reaches_stdin(tmp_path: Path):
    src = tmp_path / "read.py"
    src.write_text(
        "import sys\n"
        "print(' '.join(sys.stdin.read().split()))\n",
        encoding="utf-8",
    )
    proc = _cli(src, stdin="5 5 1\n")
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "5 5 1" in proc.stdout


@pytest.mark.skipif(find_cxx() is None or find_gdb() is None or not LEGACY.is_file(), reason="legacy.cpp or g++ is unavailable")
def test_legacy_matches_untraced_gpp(tmp_path: Path):
    """Codeforces 786B, unmodified. Traced stdout must match a normal g++ run."""
    data = tmp_path / "in.txt"
    data.write_bytes(INPUT.encode("ascii"))
    exe = tmp_path / "legacy.exe"
    cc = find_cxx()
    assert cc is not None
    built = subprocess.run(
        [cc, "-O2", "-std=c++14", "-o", str(exe), str(LEGACY)],
        check=False, capture_output=True, text=True, timeout=60,
    )
    assert built.returncode == 0, built.stderr
    plain = subprocess.run([str(exe)], check=False, capture_output=True, text=True, input=INPUT, timeout=30)
    assert plain.returncode == 0, plain.stderr
    assert EXPECTED in plain.stdout
    # A warm-cache trace of this input took 203.5s, past the old 180s cap.
    traced = _cli(LEGACY, "--input", str(data), timeout=300)
    assert traced.returncode == 0, traced.stderr + traced.stdout
    assert EXPECTED in traced.stdout
    assert data.read_bytes() == INPUT.encode("ascii")
