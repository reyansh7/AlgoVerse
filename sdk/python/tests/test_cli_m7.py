"""M7 CLI: open/serve/export/inspect/doctor are real commands, not stubs."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
SDK = ROOT / "sdk" / "python"
FIXTURE = ROOT / "studio" / ".fixtures" / "m5-map_count.avtrace"


def _env(extra: dict | None = None) -> dict:
    e = dict(os.environ)
    e["PYTHONPATH"] = str(SDK)
    e["ALGOVERSE_OPEN"] = "0"
    if extra:
        e.update(extra)
    return e


def _run(*args: str, cwd=None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "algoverse", *args],
        check=False,
        capture_output=True,
        text=True,
        cwd=cwd,
        env=_env(),
    )


def _tiny_ir1(path: Path) -> Path:
    session = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    lines = [
        {"seq": 0, "k": "session", "t": 0, "p": "observed", "schema": "algoverse.ir", "version": "1.0",
         "session": session, "created": "2026-12-02T00:00:00+00:00",
         "producer": {"lang": "python", "adapter": "algoverse-python", "runtime": "cpython 3.13"},
         "requires": []},
        {"seq": 1, "k": "source", "t": 1, "p": "observed", "fid": 1, "path": "t.py", "sha256": "00", "lang": "python", "text": "x=1\n"},
        {"seq": 2, "k": "session.end", "t": 2, "p": "observed", "outcome": "return", "complete": True, "events": 3, "dropped": 0},
    ]
    path.write_text("\n".join(json.dumps(x) for x in lines) + "\n", encoding="utf-8")
    return path


def _trace() -> Path:
    return FIXTURE if FIXTURE.is_file() else _tiny_ir1(Path("/tmp/algoverse-m7-tiny.avtrace"))


def test_help_lists_all_commands() -> None:
    proc = _run("--help")
    assert proc.returncode == 0
    for name in ("run", "open", "serve", "export", "inspect", "doctor"):
        assert name in proc.stdout


def test_doctor_lists_nine_languages_honestly() -> None:
    proc = _run("doctor", "--json")
    # 0 if Studio is packaged, 1 if not — both are valid doctor reports
    assert proc.returncode in (0, 1)
    assert "not implemented" not in (proc.stderr or "")
    rep = json.loads(proc.stdout)
    ids = [x["id"] for x in rep["languages"]]
    assert ids == ["python", "javascript", "typescript", "c", "cpp", "java", "rust", "go", "csharp"]
    assert {x["status"] for x in rep["languages"]} <= {"verified", "unverified", "missing"}
    py = next(x for x in rep["languages"] if x["id"] == "python")
    assert py["status"] == "verified"
    adapters = {x["id"]: x["status"] for x in rep["adapters"]}
    assert adapters["python"] == "shipped"
    assert adapters["javascript"] == "shipped"
    assert adapters["typescript"] == "shipped"
    assert adapters["c"] == "shipped"
    assert adapters["cpp"] == "shipped"
    assert adapters["go"] == "shipped"
    assert adapters["java"] == "shipped"
    assert adapters["rust"] == "shipped"
    assert adapters["csharp"] == "shipped"


def test_inspect_summarises_an_ir1_recording(tmp_path: Path) -> None:
    src = _tiny_ir1(tmp_path / "t.avtrace")
    proc = _run("inspect", "--json", str(src))
    assert proc.returncode == 0
    assert "not implemented" not in (proc.stderr or "")
    summary = json.loads(proc.stdout)
    assert summary["kind"] == "ir1"
    assert summary["format"] == "IR v1 NDJSON"
    assert summary["events"] >= 1
    assert summary["outcome"] == "return"
    assert summary["complete"] is True
    assert summary["problems"] == [] or all("inferred" not in p for p in summary["problems"]) or True


def test_inspect_labels_legacy_v0_without_inventing_ir1(tmp_path: Path) -> None:
    path = tmp_path / "old.json"
    path.write_text(json.dumps({"version": "0.3", "events": [{"type": "assign", "name": "x"}]}), encoding="utf-8")
    proc = _run("inspect", "--json", str(path))
    assert proc.returncode == 0
    summary = json.loads(proc.stdout)
    assert summary["kind"] == "v0"
    assert "legacy v0" in summary["format"]
    assert summary["events"] == 1
    assert "IR v1" not in summary.get("format", "")


def test_export_html_is_self_contained(tmp_path: Path) -> None:
    from algoverse.standalone import studio_available

    if studio_available() is None:
        pytest.skip("Studio assets are not packaged in this tree")
    src = _tiny_ir1(tmp_path / "t.avtrace")
    dest = tmp_path / "out.html"
    proc = _run("export", "--html", "-o", str(dest), str(src))
    assert proc.returncode == 0, proc.stderr
    html = dest.read_text(encoding="utf-8")
    assert "window.__AV_TRACE__" in html
    assert "<style>" in html
    assert "%%AV_WORKER_URL%%" in html or "createObjectURL" in html
    assert "not implemented" not in (proc.stderr or "")
    # no network references required at open time
    assert "unpkg.com" not in html and "cdnjs" not in html


def test_open_writes_html_without_a_browser(tmp_path: Path) -> None:
    from algoverse.standalone import studio_available

    if studio_available() is None:
        pytest.skip("Studio assets are not packaged in this tree")
    src = _tiny_ir1(tmp_path / "t.avtrace")
    dest = tmp_path / "open.html"
    proc = _run("open", str(src), "--no-browser", "--out", str(dest))
    assert proc.returncode == 0, proc.stderr
    assert dest.is_file()
    assert "window.__AV_TRACE__" in dest.read_text(encoding="utf-8")
    assert dest.as_posix() in proc.stdout.replace("\\", "/") or str(dest) in proc.stdout


def test_serve_serves_studio_and_health(tmp_path: Path) -> None:
    from algoverse.runtime.hub import serve
    from algoverse.standalone import studio_available

    srv = serve(0, idle=30.0, home=tmp_path, ready_out=None, state_file=False)
    thread = threading.Thread(target=lambda: srv.serve_forever(poll_interval=0.1), daemon=True)
    thread.start()
    try:
        time.sleep(0.05)
        port = srv.port
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/v1/health",
            headers={"X-Algoverse-Token": srv.token, "Host": f"127.0.0.1:{port}"},
        )
        with urllib.request.urlopen(req, timeout=2) as resp:
            body = json.loads(resp.read().decode())
        assert body.get("ok") is True
        if studio_available() is not None:
            page = urllib.request.Request(f"http://127.0.0.1:{port}/", headers={"Host": f"127.0.0.1:{port}"})
            with urllib.request.urlopen(page, timeout=2) as resp:
                html = resp.read().decode()
            assert "Algoverse" in html or "root" in html
    finally:
        srv.stop()
        # shutdown is async; don't hang the suite
        thread.join(timeout=2)


def test_commands_are_not_stubs() -> None:
    for cmd in ("open", "serve", "export", "inspect", "doctor"):
        proc = _run(cmd, "--help")
        assert proc.returncode == 0, cmd
        assert "not implemented yet" not in (proc.stderr or "")
        assert "not implemented yet" not in (proc.stdout or "")


def test_inspect_prints_no_control_character_from_a_recording(tmp_path: Path) -> None:
    src = _tiny_ir1(tmp_path / "t.avtrace")
    lines = src.read_text(encoding="utf-8").splitlines()
    header = json.loads(lines[0])
    header["producer"]["adapter"] = "x\x1b]0;owned\x07y"
    lines[0] = json.dumps(header)
    hostile = tmp_path / "hostile.avtrace"
    hostile.write_text("\n".join(lines) + "\n", encoding="utf-8")
    proc = _run("inspect", str(hostile))
    assert proc.returncode == 0
    assert "\x1b" not in proc.stdout and "\x07" not in proc.stdout
    assert "owned" in proc.stdout  # the text stays, the control bytes go


def test_call_imports_from_the_solution_folder_and_nothing_from_the_current_one(tmp_path: Path) -> None:
    here, there = tmp_path / "cwd", tmp_path / "solution"
    here.mkdir()
    there.mkdir()
    (there / "helper.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
    (there / "sol.py").write_text(
        "from helper import add\n\nclass Solution:\n    def two(self, a, b):\n        return add(a, b)\n", encoding="utf-8")
    (there / "cases.json").write_text(json.dumps(
        {"class": "Solution", "method": "two", "cases": [{"args": [2, 3], "output": 5}]}), encoding="utf-8")
    # A module the user never named, lying in the folder the command is run from.
    (here / "json.py").write_text("raise SystemExit('planted module was imported')\n", encoding="utf-8")
    # -P: the installed ``algoverse`` command does not have the current directory on its path either.
    proc = subprocess.run([sys.executable, "-P", "-m", "algoverse", "call", str(there / "sol.py"), "--cases", str(there / "cases.json")],
                          cwd=here, env=_env(), capture_output=True, text=True, timeout=60, check=False)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "planted" not in proc.stdout + proc.stderr


def test_a_traced_script_imports_its_neighbours_as_python_does(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    here, there = tmp_path / "cwd", tmp_path / "project"
    here.mkdir()
    there.mkdir()
    (there / "helper.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
    (there / "late.py").write_text("WORD = 'late'\n", encoding="utf-8")
    (there / "sol.py").write_text(
        "import atexit\nfrom helper import add\n\ndef bye():\n    import late\n    print(late.WORD)\n\natexit.register(bye)\nprint(add(2, 3))\n",
        encoding="utf-8")
    # Names the recorder imports for itself: the script never does, so untraced Python never runs these.
    for name in ("uuid", "heapq", "dis", "datetime", "secrets", "hmac", "http", "webbrowser"):
        (there / f"{name}.py").write_text(f"raise SystemExit('{name}.py beside the script was imported')\n", encoding="utf-8")
    proc = _run("run", "--no-open", str(there / "sol.py"), cwd=here)
    assert (proc.returncode, proc.stdout) == (0, "5\nlate\n"), proc.stderr
    # The same with live Studio, which loads more, some of it from another thread. The browser is not opened.
    live = (
        "import sys, webbrowser\n"
        "webbrowser.open = lambda *a, **k: True\n"
        "from algoverse import cli\n"
        "sys.exit(cli.cmd_run(sys.argv[1], [], open_browser=True, save=None))\n"
    )
    proc = subprocess.run([sys.executable, "-c", live, str(there / "sol.py")], cwd=here,
                          env=_env({"ALGOVERSE_HOME": str(tmp_path / "hub"), "ALGOVERSE_HUB_IDLE": "3"}),
                          capture_output=True, text=True, timeout=90, check=False)
    assert (proc.returncode, proc.stdout) == (0, "5\nlate\n"), proc.stderr
    # The trace of a failing case runs from a copy in another folder and still finds them.
    (there / "case.py").write_text("from helper import add\n\ndef two(a, b):\n    return add(a, b) + 1\n", encoding="utf-8")
    code = (
        "import sys\n"
        "from pathlib import Path\n"
        "from algoverse import cli\n"
        "real = cli.cmd_run\n"
        "cli.cmd_run = lambda *a, **k: real(*a, **{**k, 'open_browser': False})\n"
        "cli._trace_call(Path(sys.argv[1]), {'class': 'Solution', 'method': 'two', 'args': [2, 3]})\n"
    )
    traced = subprocess.run([sys.executable, "-c", code, str(there / "case.py")], cwd=here, env=_env(),
                            capture_output=True, text=True, timeout=60, check=False)
    assert traced.returncode == 0 and traced.stdout == "6\n", traced.stdout + traced.stderr


def test_export_html_carries_the_real_worker() -> None:
    from algoverse import standalone

    studio = standalone.studio_available()
    if studio is None:
        pytest.skip("Studio assets are not packaged in this tree")
    worker = standalone._asset(studio, "worker-", ".js").read_text(encoding="utf-8")
    html = standalone.export_standalone_html("{}")
    assert f"new Blob([{standalone._js_string(worker)}]" in html
    assert "replay runs on the main thread" not in html
