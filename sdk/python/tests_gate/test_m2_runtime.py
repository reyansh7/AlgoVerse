"""M2 runtime contract: the browser is requested *during* execution through the
production path, and the shipped runtime needs no Node/npm/Vite (ADR-0004/0007).
"""

from __future__ import annotations

import http.client
import json
import os
import re
import signal
import subprocess
import sys
import textwrap
import threading
import time
from pathlib import Path

import pytest

pytestmark = [pytest.mark.trace_m2, pytest.mark.live,
              pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+ (settrace on 3.11, sys.monitoring on 3.12+)")]
ROOT = Path(__file__).resolve().parents[3]
SDK = ROOT / "sdk" / "python"


def _kill_hub(home: Path) -> None:
    f = home / "hub.json"
    if not f.exists():
        return
    pid = json.loads(f.read_text())["pid"]
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        return
    for _ in range(100):
        try:
            os.kill(pid, 0) if os.name != "nt" else None
        except OSError:
            return
        if os.name == "nt":
            return
        time.sleep(0.05)


def _get(port: int, path: str, token: str | None = None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    h = {"Host": f"127.0.0.1:{port}"}
    if token:
        h["X-Algoverse-Token"] = token
    c.request("GET", path, headers=h)
    r = c.getresponse()
    body = r.read()
    c.close()
    return r.status, r.getheader("Content-Type"), body


def test_browser_is_requested_through_webbrowser_before_the_function_returns(monkeypatch, tmp_path):
    """Production path: @trace -> live link -> hub -> webbrowser.open(url), while the
    traced function is still running (it blocks until the open request arrives)."""
    import webbrowser

    from algoverse import trace

    monkeypatch.setenv("ALGOVERSE_HOME", str(tmp_path))
    monkeypatch.setenv("ALGOVERSE_OPEN", "1")
    monkeypatch.setenv("ALGOVERSE_HUB_IDLE", "30")
    opened = threading.Event()
    calls = []

    def fake_open(url, new=0, autoraise=True):
        # perf_counter: time.monotonic() has 15.6 ms resolution on Windows before 3.13
        calls.append((url, new, time.perf_counter()))
        opened.set()
        return True

    monkeypatch.setattr(webbrowser, "open", fake_open)
    state: dict[str, float | bool] = {}

    @trace(live=True)
    def work(xs):
        t0 = time.monotonic()
        while not opened.is_set() and time.monotonic() - t0 < 20:
            xs.append(len(xs))
            opened.wait(0.05)
        state["opened_before_return"] = opened.is_set()
        state["returned_at"] = time.perf_counter()
        return xs

    try:
        data: list[int] = []
        assert work(data) is data
        assert state["opened_before_return"] is True
        url, new, at = calls[0]
        assert at < state["returned_at"] and new == 2
        # The browser's command line gets a one-time code, never the token.
        assert re.fullmatch(r"http://127\.0\.0\.1:\d+/#session=[0-9a-f-]+&code=[A-Za-z0-9_-]{32}", url)
        rec = trace.last
        session, token = rec.url.split("&token=")
        assert url.startswith(session + "&") and token not in url
        assert rec.timings["browser_launch_request_s"] < rec.timings.get("hub_ready_s", 0) + 1.0
        assert rec.wait_live(10)
    finally:
        _kill_hub(tmp_path)


DRIVER = textwrap.dedent('''
    import json, os, runpy, shutil, sys, webbrowser
    print(json.dumps({t: shutil.which(t) for t in ("node", "npm", "npx", "vite")}), flush=True)
    class Rec(webbrowser.BaseBrowser):
        def open(self, url, new=0, autoraise=True):
            print("URL " + url, flush=True)
            return True
    webbrowser.register("rec", None, Rec("rec"), preferred=True)
    sys.argv = [sys.argv[1]]
    runpy.run_path(sys.argv[0], run_name="__main__")
''')


def test_runtime_needs_no_node_and_serves_only_the_prebuilt_studio(tmp_path):
    from algoverse.runtime import hub

    studio = Path(hub.STUDIO_DIR)
    assert studio == (SDK / "algoverse" / "_studio").resolve()
    assert (studio / "index.html").is_file(), (
        "prebuilt Studio missing: run `npm run build` in studio/ (build time only; see studio/README.md)")
    driver = tmp_path / "driver.py"
    driver.write_text(DRIVER, encoding="utf-8")
    home = tmp_path / "home"
    pybin = str(Path(sys.executable).parent)
    env = {k: v for k, v in os.environ.items() if k.upper() not in ("PATH", "NODE_PATH", "NPM_CONFIG_PREFIX")}
    env.update({"PATH": pybin, "PYTHONPATH": str(SDK), "ALGOVERSE_HOME": str(home), "ALGOVERSE_OPEN": "1",
                "ALGOVERSE_HUB_IDLE": "30", "PYTHONUTF8": "1"})
    try:
        p = subprocess.run([sys.executable, str(driver), str(ROOT / "examples" / "m2" / "bubble_sort.py")],
                           capture_output=True, text=True, env=env, timeout=90, cwd=str(tmp_path))
        assert p.returncode == 0, p.stderr
        first = json.loads(p.stdout.splitlines()[0])
        assert first == {"node": None, "npm": None, "npx": None, "vite": None}
        assert any(l.startswith("URL http://127.0.0.1:") for l in p.stdout.splitlines())
        info = json.loads((home / "hub.json").read_text())
        port, token = info["port"], info["token"]
        status, ctype, body = _get(port, "/")
        html = body.decode("utf-8")
        assert status == 200 and ctype.startswith("text/html")
        assert 'id="root"' in html and "not built" not in html
        assets = re.findall(r'(?:src|href)="\./(assets/[^"]+)"', html)
        assert any(a.endswith(".js") for a in assets) and any(a.endswith(".css") for a in assets)
        for a in assets:
            s, ct, b = _get(port, "/" + a)
            assert s == 200 and b == (studio / a).read_bytes()
        s, _, b = _get(port, "/v1/sessions", token)
        sessions = json.loads(b)["sessions"]
        assert sessions and sessions[-1]["ended"] is True and sessions[-1]["events"] > 50
        # nothing outside _studio is reachable
        for bad in ("/../hub.json", "/assets/../../hub.json", "/sessions", "/BUILT_BY.txt", "/package.json"):
            assert _get(port, bad)[0] == 404
    finally:
        _kill_hub(home)


def test_animate_is_a_thin_wrapper_over_trace(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    import algoverse
    from algoverse import animate, trace

    def sort_in_place(xs):
        for i in range(len(xs)):
            for j in range(len(xs) - 1 - i):
                if xs[j] > xs[j + 1]:
                    xs[j], xs[j + 1] = xs[j + 1], xs[j]
        return xs

    data = [3, 1, 2]
    out = animate(sort_in_place, data)
    assert out is data and data == [1, 2, 3]  # same object, sorted in place
    rec = trace.last
    assert rec.outcome == "return" and rec.complete
    assert any(e["k"] == "obj.mut" for e in rec.events())
    assert "animate" in algoverse.__all__

    class Boom(Exception):
        pass

    def bad():
        raise Boom("x")

    monkeypatch.setenv("ALGOVERSE_QUIET", "1")
    try:
        animate(bad)
    except Boom as e:
        assert e.args == ("x",)
    else:  # pragma: no cover
        raise AssertionError("exception must propagate")
