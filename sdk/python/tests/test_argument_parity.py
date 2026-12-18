"""A traced program receives exactly the arguments the untraced one does, in every release language."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.java import find_java, find_javac
from test_trace_fidelity import ENV

# Spaces, quotes, a tab, backslashes (trailing too), an empty argument, a shell metacharacter and non-ASCII.
ARGS = ["plain", "two words", 'say "hi"', "x\ty", "back\\slash", "", "trail\\", "a'b", "sp \\", "--flag=1", "$HOME", "a;b", "é"]

PYTHON = "import sys\nfor a in sys.argv[1:]:\n    print(repr(a))\nprint(len(sys.argv) - 1)\n"
JAVA = """public class Main {
    public static void main(String[] args) {
        for (String a : args) System.out.println("[" + a.replace("\\t", "\\\\t") + "]");
        System.out.println(args.length);
    }
}
"""
CPP = """#include <cstdio>
int main(int argc, char** argv) {
    for (int i = 1; i < argc; i++) printf("[%s]\\n", argv[i]);
    printf("%d\\n", argc - 1);
}
"""


def _env() -> dict[str, str]:
    env = dict(os.environ, **ENV)
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    return env


def _run(cmd: list[str], cwd: Path) -> tuple[int, bytes]:
    proc = subprocess.run(cmd, cwd=cwd, env=_env(), capture_output=True, stdin=subprocess.DEVNULL, timeout=300, check=False)
    return proc.returncode, proc.stdout.replace(b"\r\n", b"\n")


def _traced(tmp_path: Path, script: Path, args: list[str] = ARGS) -> tuple[int, bytes]:
    return _run([sys.executable, "-m", "algoverse", "run", "--no-open", "--save", str(tmp_path / "t.avtrace"), str(script), "--", *args], tmp_path)


def test_python_receives_the_same_arguments(tmp_path):
    script = tmp_path / "args.py"
    script.write_text(PYTHON, encoding="utf-8")
    assert _traced(tmp_path, script) == _run([sys.executable, str(script), *ARGS], tmp_path)


@pytest.mark.skipif(find_javac() is None or find_java() is None, reason="javac or java is not on PATH")
def test_java_receives_the_same_arguments(tmp_path):
    script = tmp_path / "Main.java"
    script.write_text(JAVA, encoding="utf-8")
    subprocess.run([find_javac(), "-d", str(tmp_path / "out"), str(script)], check=True)
    assert _traced(tmp_path, script) == _run([find_java(), "-cp", str(tmp_path / "out"), "Main", *ARGS], tmp_path)


@pytest.mark.skipif(shutil.which("g++", path=ENV.get("PATH")) is None, reason="g++ is not available")
def test_cpp_receives_the_same_arguments(tmp_path):
    script = tmp_path / "args.cpp"
    script.write_text(CPP, encoding="utf-8")
    exe = tmp_path / ("args.exe" if os.name == "nt" else "args")
    subprocess.run([shutil.which("g++", path=ENV.get("PATH")), "-g", "-static" if os.name == "nt" else "-g", "-o", str(exe), str(script)], check=True, env=_env())
    args = [a for a in ARGS if os.name != "nt" or '"' not in a]  # see the next test
    assert _traced(tmp_path, script, args) == _run([str(exe), *args], tmp_path)


@pytest.mark.skipif(os.name != "nt" or shutil.which("g++", path=ENV.get("PATH")) is None, reason="a Windows GDB limitation")
def test_cpp_refuses_an_argument_it_cannot_pass_rather_than_altering_it(tmp_path):
    script = tmp_path / "args.cpp"
    script.write_text(CPP, encoding="utf-8")
    code, out = _traced(tmp_path, script, ['say "hi"'])
    assert code != 0 and out == b""
