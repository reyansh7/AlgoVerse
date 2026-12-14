"""`algoverse run` must leave stdout, stderr and the exit status as the program made them."""
from __future__ import annotations

import json
import os
import subprocess
import time
import sys
from pathlib import Path

import pytest
from algoverse.adapters import gdbmi
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.csharp import find_dotnet, find_netcoredbg
from algoverse.adapters.go import find_dlv, find_go
from algoverse.adapters.javascript import find_node
from algoverse.adapters.rust import find_rustc
from algoverse.adapters.c import find_gdb
from test_trace_fidelity import needs_cxx

SDK = Path(__file__).resolve().parents[1]
needs_node = pytest.mark.skipif(not find_node(), reason="node is not available")
needs_rust = pytest.mark.skipif(not (find_rustc() and find_gdb()), reason="rustc and gdb are not available")
needs_go = pytest.mark.skipif(not (find_go() and find_dlv()), reason="go and dlv are not available")
needs_cs = pytest.mark.skipif(not (find_dotnet() and find_netcoredbg()), reason="dotnet and netcoredbg are not available")


def _run(tmp_path: Path, name: str, source: str, *options: str, stdin: bytes = b""):
    (tmp_path / name).write_text(source, encoding="utf-8", newline="\n")
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0"}
    command = [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", *options, name]
    done = subprocess.run(command, cwd=tmp_path, env=env, input=stdin, capture_output=True, timeout=120)
    trace = tmp_path / "t.avtrace"
    events = [json.loads(line) for line in trace.read_text(encoding="utf-8").splitlines()] if trace.is_file() else []
    return done.returncode, done.stdout.replace(b"\r", b""), done.stderr.replace(b"\r", b""), events


def _assert_timed_out(code: int, out: bytes, events: list[dict]) -> None:
    assert (code, out) == (124, b"start\n")
    end = events[-1]
    assert (end["k"], end["outcome"], end["complete"]) == ("session.end", "timeout", False)
    assert any(e["k"] == "gap" and e["reason"] == "timeout" for e in events)


def test_python_exit_status_adds_nothing_to_stderr(tmp_path):
    source = "import sys\nprint('e', file=sys.stderr)\nsys.exit(3)\n"
    code, out, err, _ = _run(tmp_path, "main.py", source)
    assert (code, out, err) == (3, b"", b"e\n")


def _what_gdb_reports(folder) -> str:
    """For a failing status assertion on Windows: how each way of linking ends,
    untraced and under GDB with the runtime's own exception filter stood in for."""
    commands = ("-exec-run", '-interpreter-exec console "signal 0"',
                '-data-evaluate-expression "(unsigned)$_siginfo.ExceptionCode"', "-stack-list-frames 0 8",
                "-exec-continue", "-data-evaluate-expression $_exitcode", "-gdb-exit")
    seen = []
    for name, flags in (("dynamic", []), ("static", ["-static"])):
        program = folder / f"{name}.exe"
        subprocess.run([find_cxx(), "-g", "-O0", *flags, "-std=c++17", "main.cpp", "-o", program.name], cwd=folder)
        native = subprocess.run([str(program)], cwd=folder, capture_output=True, timeout=60)
        seen.append(f"== {name}: native status {native.returncode} stderr {native.stderr!r}")
        proc = subprocess.Popen([find_gdb(), "--interpreter=mi", "--nx", "-q", program.name], cwd=folder,
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        try:
            for line in commands:
                proc.stdin.write((line + "\n").encode())
                proc.stdin.flush()
                time.sleep(3)
            out = proc.communicate(timeout=30)[0].decode("utf-8", "replace")
        except (OSError, subprocess.TimeoutExpired) as exc:
            proc.kill()
            out = repr(exc)
        seen += [line for line in out.splitlines() if not line.startswith(("=library", "=thread", "(gdb)"))]
    return "\n".join(seen)


@needs_cxx
def test_cxx_uncaught_exception_ends_as_it_does_untraced_and_is_not_caught(tmp_path):
    source = ('#include <iostream>\n#include <stdexcept>\n'
              'int main() { std::cout << "before" << std::endl; throw std::runtime_error("x"); }\n')
    code, out, err, events = _run(tmp_path, "main.cpp", source)
    # What the message and status are depends on the compiler's runtime library.
    subprocess.run([find_cxx(), "-std=c++17", "main.cpp", "-o", "native.exe"], cwd=tmp_path, check=True)
    native = subprocess.run([str(tmp_path / "native.exe")], cwd=tmp_path, capture_output=True, timeout=60)
    if code & 0xFFFFFFFF != native.returncode & 0xFFFFFFFF:  # captured output is not truncated
        print(_what_gdb_reports(tmp_path))
    assert (code & 0xFFFFFFFF, out) == (native.returncode & 0xFFFFFFFF, b"before\n"), err
    assert native.stderr.replace(b"\r", b"") in err
    kinds = [e["k"] for e in events]
    assert "exc.raise" in kinds and "exc.handled" not in kinds
    assert events[-1]["outcome"] == "exception"


@needs_node
def test_javascript_endless_loop_stops_at_the_timeout(tmp_path):
    source = "console.log('start');\nlet x = 0;\nfor (;;) { x = (x + 1) % 5; }\n"
    code, out, _, events = _run(tmp_path, "main.js", source, "--timeout", "5")
    _assert_timed_out(code, out, events)


@needs_node
def test_javascript_program_waiting_for_slow_input_is_not_killed(tmp_path):
    source = ("function read() {\n  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25000);\n"
              "  return 7;\n}\nconsole.log(read());\n")
    code, out, _, _ = _run(tmp_path, "main.js", source)
    assert (code, out) == (0, b"7\n")


@needs_go
def test_go_endless_loop_stops_at_the_timeout(tmp_path):
    source = 'package main\nimport "fmt"\nfunc main() {\n\tfmt.Println("start")\n\tx := 0\n\tfor {\n\t\tx = (x + 1) % 5\n\t}\n}\n'
    code, out, _, events = _run(tmp_path, "main.go", source, "--timeout", "5")
    _assert_timed_out(code, out, events)


@needs_cs
def test_csharp_keeps_stderr_apart_from_stdout(tmp_path):
    source = ('using System;\nclass Program {\n  static int Main() {\n    Console.WriteLine("42");\n'
              '    Console.Error.WriteLine("e");\n    return 3;\n  }\n}\n')
    code, out, err, _ = _run(tmp_path, "Program.cs", source)
    assert (code, out, err) == (3, b"42\n", b"e\n")


@needs_cs
def test_csharp_unhandled_exception_is_not_success(tmp_path):
    source = ('using System;\nclass Program {\n  static void Main() {\n    Console.WriteLine("before");\n'
              '    var d = 0;\n    Console.WriteLine(1 / d);\n  }\n}\n')
    code, out, err, events = _run(tmp_path, "Program.cs", source)
    assert code != 0 and out == b"before\n"
    assert b"DivideByZeroException" in err
    assert events[-1]["outcome"] == "exception"


@needs_cs
def test_csharp_endless_loop_stops_at_the_timeout(tmp_path):
    source = ('using System;\nclass Program {\n  static void Main() {\n    Console.WriteLine("start");\n'
              '    var x = 0;\n    while (true) { x = (x + 1) % 5; }\n  }\n}\n')
    code, out, _, events = _run(tmp_path, "Program.cs", source, "--timeout", "5")
    _assert_timed_out(code, out, events)


@needs_node
def test_javascript_every_call_is_entered_and_left_once(tmp_path):
    source = "function f(n) {\n  return n * 2;\n}\nfunction main() {\n  const a = f(1);\n  const b = f(2);\n  return a + b;\n}\nmain();\n"
    _, _, _, events = _run(tmp_path, "main.js", source)
    entered = [e["fr"] for e in events if e["k"] == "frame.enter"]
    left = [e["fr"] for e in events if e["k"] == "frame.exit"]
    assert sorted(entered) == sorted(left) and len(set(entered)) == len(entered) == 4


@needs_node
def test_javascript_callbacks_after_the_script_returns_are_recorded(tmp_path):
    source = ("let total = 0;\nfunction later() {\n  total = 41 + 1;\n  console.log(total);\n}\n"
              "setTimeout(later, 10);\n")
    code, out, _, events = _run(tmp_path, "main.js", source)
    assert (code, out) == (0, b"42\n")
    assert any(e["k"] == "frame.enter" and e["fn"]["name"] == "later" for e in events)
    assert any(e["k"] == "line" and e["loc"]["l"] == 3 for e in events)
    assert events[-1]["complete"] is True


@needs_cs
def test_csharp_stdout_is_byte_for_byte_what_the_program_wrote(tmp_path):
    source = ('using System;\nclass Program {\n  static void Main() {\n    Console.WriteLine(41 + 1);\n'
              '    Console.Write(1);\n    Console.Write("\\n");\n    Console.WriteLine();\n  }\n}\n')
    (tmp_path / "Program.cs").write_text(source, encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0"}
    done = subprocess.run([sys.executable, "-m", "algoverse", "run", "--no-open", "Program.cs"],
                          cwd=tmp_path, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=120)
    newline = os.linesep.encode()
    assert done.stdout == b"42" + newline + b"1\n" + newline


@needs_cxx
def test_cxx_uncaught_rethrow_is_not_caught(tmp_path):
    source = ('#include <stdexcept>\nint main() {\n  try {\n    throw std::runtime_error("x");\n'
              '  } catch (...) {\n    throw;\n  }\n}\n')
    _, _, _, events = _run(tmp_path, "main.cpp", source)
    assert sum(e["k"] == "exc.handled" for e in events) == 1  # the first catch only
    assert events[-1]["outcome"] == "exception"


@needs_rust
def test_rust_panic_is_recorded_as_an_exception(tmp_path):
    source = 'fn main() {\n    let v = vec![1];\n    let i = 5;\n    println!("{}", v[i]);\n}\n'
    code, _, err, events = _run(tmp_path, "main.rs", source)
    assert code == 101 and b"panicked at" in err
    assert events[-1]["outcome"] == "exception"


def test_python_exit_is_a_normal_end(tmp_path):
    _, _, _, events = _run(tmp_path, "main.py", "import sys\nsys.exit(3)\n")
    assert events[-1]["outcome"] == "return"


@needs_node
def test_javascript_promise_callbacks_are_recorded(tmp_path):
    source = "let total = 0;\nPromise.resolve().then(() => {\n  total = 5;\n});\n"
    _, _, _, events = _run(tmp_path, "main.js", source)
    assert any(e["k"] == "line" and e["loc"]["l"] == 3 for e in events)


@needs_cs
@pytest.mark.skipif(os.name != "nt", reason="Windows exit statuses")
@pytest.mark.parametrize(("body", "status"), [
    ("var d = 0;\n    var q = 1 / d;", 0xC0000094),
    ('throw new System.Exception("x");', 0xE0434352),
])
def test_csharp_crash_status_matches_an_untraced_run(tmp_path, body, status):
    source = "class Program {\n  static void Main() {\n    %s\n  }\n}\n" % body
    code, _, _, _ = _run(tmp_path, "Program.cs", source)
    assert code & 0xFFFFFFFF == status


def test_a_debugger_message_on_the_same_line_adds_nothing_to_the_output():
    """Output with no newline shares its line with GDB's next record, CRLF and all."""
    session = gdbmi.GdbSession.__new__(gdbmi.GdbSession)
    blob = 'tail 3 ~"[Thread 1.0x1 (id 2) exited with code 0]\\n"\r\n=thread-exited,id="2",group-id="i1"\r\n'
    leftover = session._split(blob)[1]
    assert "".join(gdbmi.program_text(line) for line in leftover) == "tail 3 "
    leftover = session._split("a whole line\r\nnext\r\n")[1]
    assert "".join(gdbmi.program_text(line) for line in leftover) == "a whole line\r\nnext\r\n"


@needs_cxx
@pytest.mark.skipif(os.name != "nt", reason="a Windows fast-fail")
def test_cxx_fast_fail_keeps_the_status_the_program_dies_with(tmp_path):
    source = ('#include <intrin.h>\n#include <iostream>\n'
              'int main() { std::cout << "before" << std::endl; __fastfail(7); }\n')
    code, out, _, events = _run(tmp_path, "main.cpp", source)
    assert (code & 0xFFFFFFFF, out) == (0xC0000409, b"before\n")
    assert events[-1]["outcome"] == "exception"


@needs_cxx
@pytest.mark.skipif(os.name != "nt", reason="libgcc's Windows exception code")
def test_cxx_gcc_exception_left_to_the_runtime_filter_continues_as_untraced(tmp_path):
    # The C runtime's filter resumes this code. Windows does not call that filter
    # under a debugger, so the tracer has to resume it: an uncaught throw on some
    # toolchains reaches std::terminate only this way.
    source = ('#include <windows.h>\n#include <cstdio>\n'
              'int main() { RaiseException(0x20474343, 0, 0, nullptr);\n'
              '    std::puts("continued");\n    return 7; }\n')
    code, out, _, events = _run(tmp_path, "main.cpp", source)
    subprocess.run([find_cxx(), "-std=c++17", "main.cpp", "-o", "native.exe"], cwd=tmp_path, check=True)
    native = subprocess.run([str(tmp_path / "native.exe")], cwd=tmp_path, capture_output=True, timeout=60)
    assert (native.returncode, native.stdout.replace(b"\r", b"")) == (7, b"continued\n")
    assert (code, out) == (7, b"continued\n")
    assert events[-1]["outcome"] == "return"


@needs_cxx
def test_cxx_terminate_handler_runs_as_it_does_untraced(tmp_path):
    source = ('#include <cstdio>\n#include <cstdlib>\n#include <exception>\n#include <stdexcept>\n'
              'int main() { std::set_terminate([] { std::fputs("handled", stderr); std::_Exit(7); });\n'
              '    throw std::runtime_error("x"); }\n')
    code, _, err, _ = _run(tmp_path, "main.cpp", source)
    assert code == 7 and b"handled" in err
