"""P0: short-lived @trace must persist a non-empty session and leave a living hub."""

from __future__ import annotations

import http.client
import json
import os
import signal
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

from algoverse.runtime import hub as hubmod
from algoverse.runtime import hub_client

pytestmark = pytest.mark.live
SDK = Path(__file__).resolve().parents[1]


def _kill_hub(home: Path) -> None:
    f = home / "hub.json"
    if not f.exists():
        return
    try:
        pid = json.loads(f.read_text(encoding="utf-8"))["pid"]
    except (OSError, ValueError, KeyError):
        return
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        pass
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True)


def _get(port: int, path: str, token: str | None = None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    h = {"Host": f"127.0.0.1:{port}"}
    if token:
        h["X-Algoverse-Token"] = token
    c.request("GET", path, headers=h)
    r = c.getresponse()
    body = r.read()
    c.close()
    return r.status, body


def test_session_file_is_not_created_until_events_arrive(tmp_path):
    studio = tmp_path / "studio"
    (studio / "assets").mkdir(parents=True)
    (studio / "index.html").write_text("<!doctype html><title>t</title>", encoding="utf-8")
    srv = hubmod.HubServer(("127.0.0.1", 0), idle_timeout=600, home=tmp_path / "home", studio_dir=studio)
    sid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    sess = srv.session(sid, create=True)
    assert sess is not None
    path = tmp_path / "home" / "sessions" / f"{sid}.avtrace"
    assert not path.exists()
    sess.append(['{"seq":0,"k":"session","t":0,"p":"observed","session":"%s"}' % sid])
    assert path.is_file() and path.stat().st_size > 0
    srv.stop()
    srv.server_close()


def test_hub_hydrates_persisted_session_on_get(tmp_path):
    studio = tmp_path / "studio"
    (studio / "assets").mkdir(parents=True)
    (studio / "index.html").write_text("<!doctype html><title>t</title>", encoding="utf-8")
    home = tmp_path / "home"
    store = home / "sessions"
    store.mkdir(parents=True)
    sid = "11111111-2222-3333-4444-555555555555"
    line = json.dumps({"seq": 0, "k": "session", "t": 0, "p": "observed", "session": sid, "entry": "saved"})
    (store / f"{sid}.avtrace").write_text(line + "\n", encoding="utf-8")
    srv = hubmod.HubServer(("127.0.0.1", 0), idle_timeout=600, home=home, studio_dir=studio)
    t = __import__("threading").Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    t.start()
    try:
        status, body = _get(srv.port, f"/v1/sessions/{sid}/events", srv.token)
        assert status == 200, body
        assert json.loads(body.splitlines()[0])["entry"] == "saved"
    finally:
        srv.stop()
        srv.server_close()
        t.join(timeout=5)


def test_short_lived_trace_posts_and_leaves_hub_alive(tmp_path):
    """The five-line developer workflow: process exits, Studio must still have events."""
    home = tmp_path / "home"
    prog = tmp_path / "bubble.py"
    prog.write_text(textwrap.dedent("""\
        from algoverse import trace

        @trace
        def bubble_sort(arr):
            for i in range(len(arr)):
                for j in range(len(arr) - i - 1):
                    if arr[j] > arr[j + 1]:
                        arr[j], arr[j + 1] = arr[j + 1], arr[j]
            return arr

        print(bubble_sort([3, 1, 2]))
        rec = __import__("algoverse").trace.last
        print("URL", rec.url)
        print("EVENTS", sum(1 for _ in rec.events()))
    """), encoding="utf-8")
    driver = tmp_path / "driver.py"
    driver.write_text(textwrap.dedent("""\
        import runpy, sys, webbrowser
        class Rec(webbrowser.BaseBrowser):
            def open(self, url, new=0, autoraise=True):
                print("BROWSER", url, flush=True)
                return True
        webbrowser.register("rec", None, Rec("rec"), preferred=True)
        sys.argv = [sys.argv[1]]
        runpy.run_path(sys.argv[0], run_name="__main__")
    """), encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_HOME": str(home),
           "ALGOVERSE_OPEN": "1", "ALGOVERSE_HUB_IDLE": "30", "ALGOVERSE_QUIET": "1",
           "PYTHONUTF8": "1"}
    env.pop("ALGOVERSE_NO_PLAYER", None)
    try:
        p = subprocess.run([sys.executable, str(driver), str(prog)], capture_output=True, text=True,
                           env=env, timeout=60, cwd=str(tmp_path))
        assert p.returncode == 0, p.stderr
        assert "[1, 2, 3]" in p.stdout
        assert "URL http://127.0.0.1:" in p.stdout
        assert any(l.startswith("BROWSER http://127.0.0.1:") for l in p.stdout.splitlines())
        info = json.loads((home / "hub.json").read_text(encoding="utf-8"))
        status, body = _get(info["port"], "/v1/health", info["token"])
        assert status == 200 and json.loads(body)["ok"] is True
        status, body = _get(info["port"], "/v1/sessions", info["token"])
        assert status == 200
        sessions = json.loads(body)["sessions"]
        assert sessions, body
        assert sessions[-1]["events"] > 0 and sessions[-1]["ended"] is True
        files = list((home / "sessions").glob("*.avtrace"))
        assert files, "no session file written"
        assert all(f.stat().st_size > 0 for f in files), [ (f.name, f.stat().st_size) for f in files ]
    finally:
        _kill_hub(home)
