"""Nothing `algoverse run` started may outlive it, whether it times out or is killed.

Each program appends to a heartbeat file forever; a file that still grows after
the run is over belongs to a process that was left behind.
"""
from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest
from algoverse.adapters.java import find_javac
from test_run_parity import SDK, needs_cs, needs_go, needs_node, needs_rust
from test_trace_fidelity import needs_cxx

needs_java = pytest.mark.skipif(not find_javac(), reason="needs a JDK")

_JS = "const fs = require('fs');\nconst wait = new Int32Array(new SharedArrayBuffer(4));\nfor (;;) { fs.appendFileSync('beat', '.'); Atomics.wait(wait, 0, 0, 50); }\n"
PROGRAMS = {
    "main.py": "import time\nwhile True:\n    with open('beat', 'a') as f:\n        f.write('.')\n    time.sleep(0.05)\n",
    "main.c": "#define _DEFAULT_SOURCE\n#include <stdio.h>\n#ifdef _WIN32\n#include <windows.h>\n#define NAP() Sleep(50)\n#else\n#include <unistd.h>\n#define NAP() usleep(50000)\n#endif\nint main(void) {\n  for (;;) {\n    FILE *f = fopen(\"beat\", \"a\");\n    fputc('.', f);\n    fclose(f);\n    NAP();\n  }\n}\n",
    "main.cpp": "#include <chrono>\n#include <fstream>\n#include <thread>\nint main() {\n  for (;;) {\n    std::ofstream(\"beat\", std::ios::app) << '.';\n    std::this_thread::sleep_for(std::chrono::milliseconds(50));\n  }\n}\n",
    "Main.java": "import java.nio.file.*;\npublic class Main {\n  public static void main(String[] a) throws Exception {\n    while (true) {\n      Files.writeString(Path.of(\"beat\"), \".\", StandardOpenOption.CREATE, StandardOpenOption.APPEND);\n      Thread.sleep(50);\n    }\n  }\n}\n",
    "main.js": _JS,
    "main.ts": "declare const require: any;\n" + _JS.replace("const fs", "const fs: any"),
    "main.rs": "use std::io::Write;\nfn main() {\n    loop {\n        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(\"beat\").unwrap();\n        f.write_all(b\".\").unwrap();\n        std::thread::sleep(std::time::Duration::from_millis(50));\n    }\n}\n",
    "main.go": "package main\nimport (\n\t\"os\"\n\t\"time\"\n)\nfunc main() {\n\tfor {\n\t\tf, _ := os.OpenFile(\"beat\", os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)\n\t\tf.WriteString(\".\")\n\t\tf.Close()\n\t\ttime.Sleep(50 * time.Millisecond)\n\t}\n}\n",
    "Program.cs": "using System.IO;\nusing System.Threading;\nclass Program {\n  static void Main() {\n    while (true) {\n      File.AppendAllText(\"beat\", \".\");\n      Thread.Sleep(50);\n    }\n  }\n}\n",
}
MARKS = {"main.c": needs_cxx, "main.cpp": needs_cxx, "Main.java": needs_java, "main.js": needs_node,
         "main.ts": needs_node, "main.rs": needs_rust, "main.go": needs_go, "Program.cs": needs_cs}
CASES = [pytest.param(name, marks=[MARKS[name]] if name in MARKS else [], id=name) for name in PROGRAMS]


def _start(tmp_path: Path, name: str, *options: str, **popen) -> subprocess.Popen:
    (tmp_path / name).write_text(PROGRAMS[name], encoding="utf-8", newline="\n")
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0"}
    command = [sys.executable, "-m", "algoverse", "run", "--no-open", *options, name]
    return subprocess.Popen(command, cwd=tmp_path, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **popen)


def _wait_for_beat(run: subprocess.Popen, beat: Path) -> None:
    end = time.monotonic() + 90
    while not beat.exists() and time.monotonic() < end and run.poll() is None:
        time.sleep(0.1)
    assert beat.exists(), "the program never started"


def _assert_quiet(beat: Path) -> None:
    time.sleep(1.0)
    size = beat.stat().st_size
    time.sleep(1.0)
    assert beat.stat().st_size == size, "the traced program is still running"


@pytest.mark.parametrize("name", CASES)
def test_nothing_survives_a_timeout(tmp_path, name):
    run = _start(tmp_path, name, "--timeout", "6")
    assert run.wait(timeout=120) == 124
    _assert_quiet(tmp_path / "beat")


@pytest.mark.parametrize("name", CASES)
def test_nothing_survives_a_killed_run(tmp_path, name):
    run = _start(tmp_path, name)
    beat = tmp_path / "beat"
    _wait_for_beat(run, beat)
    run.kill()  # only the CLI itself, as an editor's stop button would
    run.wait(timeout=10)
    _assert_quiet(beat)


# What a terminal or a supervisor sends: Ctrl-C (Ctrl-Break to a process group on
# Windows) and a polite request to stop.
INTERRUPTS = ["CTRL_BREAK_EVENT"] if os.name == "nt" else ["SIGINT", "SIGTERM"]


@pytest.mark.parametrize("sent", INTERRUPTS)
@pytest.mark.parametrize("name", CASES)
def test_nothing_survives_an_interrupted_run(tmp_path, name, sent):
    if sys.platform == "win32":
        group = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
    else:
        group = {"start_new_session": True}
    run = _start(tmp_path, name, **group)
    beat = tmp_path / "beat"
    _wait_for_beat(run, beat)
    number = getattr(signal, sent)
    if sent == "SIGINT":
        if sys.platform == "win32":  # an if, not an assert: mypy narrows on this form inside a function
            raise AssertionError("INTERRUPTS lists SIGINT only off Windows")
        os.killpg(run.pid, number)  # the terminal signals the whole foreground group
    else:
        run.send_signal(number)
    run.wait(timeout=30)
    _assert_quiet(beat)
