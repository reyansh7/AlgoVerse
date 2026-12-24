"""RELEASE GATE (M2): the new hub (``algoverse.runtime.hub``) meets the ADR-0004 contract.

These are the 9 contract tests that fail on the old viewer
(``test_security_viewer.py``), ported to the hub's routes, plus an idle-shutdown
test with a real child process. HTTP tests run the hub IN-PROCESS on
127.0.0.1:0 and shut it down in ``finally``; the spawn test replaces
``subprocess.Popen`` with a recorder; the idle test starts one real hub child
and always kills it.
"""

from __future__ import annotations

import http.client
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

import pytest

from algoverse.runtime import hub as hubmod
from algoverse.runtime import hub_client

pytestmark = pytest.mark.security
EVIL = "https://evil.example"


@pytest.fixture
def hub(tmp_path):
    studio = tmp_path / "studio"
    (studio / "assets").mkdir(parents=True)
    (studio / "index.html").write_text("<!doctype html><title>t</title>", encoding="utf-8")
    srv = hubmod.HubServer(("127.0.0.1", 0), idle_timeout=600, home=tmp_path / "home", studio_dir=studio)
    t = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    t.start()
    try:
        yield srv
    finally:
        srv.stopping.set()
        srv.shutdown()
        srv.server_close()
        t.join(timeout=5)


def request(srv, method, path, *, headers=None, body=None, token=True):
    port = srv.port
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        hdrs = {"Host": f"127.0.0.1:{port}"}
        if token:
            hdrs[hubmod.TOKEN_HEADER] = srv.token
        hdrs.update(headers or {})
        for k, v in hdrs.items():
            if v is not None:
                conn.putheader(k, v)
        if body is not None:
            conn.putheader("Content-Length", str(len(body)))
        conn.endheaders(body)
        resp = conn.getresponse()
        return resp.status, resp.getheaders(), resp.read()
    finally:
        conn.close()


def header_values(headers, name):
    return [v for k, v in headers if k.lower() == name.lower()]


def load(srv) -> str:
    sid = str(uuid.uuid4())
    lines = [json.dumps({"seq": 0, "k": "session", "t": 0, "p": "observed", "session": sid}),
             json.dumps({"seq": 1, "k": "diag", "t": 1, "p": "observed", "level": "info", "code": "x",
                         "message": "y"})]
    status, _, _ = request(srv, "POST", f"/v1/sessions/{sid}/events",
                           headers={"Content-Type": "application/x-ndjson"},
                           body=("\n".join(lines) + "\n").encode())
    assert status == 200
    return sid


# --- bind address and ownership -------------------------------------------

def test_in_process_hub_binds_loopback_only(hub):
    assert hub.server_address[0] == "127.0.0.1"
    with pytest.raises(ValueError):
        hubmod.HubServer(("0.0.0.0", 0))


def test_hub_spawn_is_loopback_and_owned(monkeypatch, tmp_path):
    calls = []

    class FakeStdout:
        def readline(self):
            return json.dumps({"port": 1, "token": "t", "pid": 2}).encode() + b"\n"

        def close(self):
            pass

    class FakePopen:
        def __init__(self, args, **kwargs):
            calls.append((args, kwargs))
            self.stdout = FakeStdout()

    monkeypatch.setattr(hub_client.subprocess, "Popen", FakePopen)
    hub_client.ensure_hub(home=tmp_path, idle=5)
    (args, kwargs), = calls
    assert "--host" not in args  # HubServer refuses non-loopback binds; no host knob exists
    assert "--idle" in args and args[args.index("--idle") + 1] == "5"
    # The hub must outlive the traced process (Studio opens after the algorithm
    # returns) and still idle-exit. Windows job objects require breakaway.
    if sys.platform == "win32":
        flags = kwargs.get("creationflags", 0)
        assert flags & hub_client.CREATE_BREAKAWAY_FROM_JOB
        assert flags & getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        # DETACHED_PROCESS makes Windows ignore CREATE_NO_WINDOW.
        assert not (flags & getattr(subprocess, "DETACHED_PROCESS", 0x00000008))
    else:
        assert kwargs.get("start_new_session") is True


# --- cross-origin and DNS rebinding ----------------------------------------

def test_session_read_has_no_cors_headers(hub):
    sid = load(hub)
    for path in (f"/v1/sessions/{sid}/events", "/v1/sessions", "/"):
        _, headers, _ = request(hub, "GET", path, headers={"Origin": EVIL})
        assert not [k for k, _ in headers if k.lower().startswith("access-control-")], (path, headers)


def test_cross_origin_session_read_is_refused(hub):
    sid = load(hub)
    status, _, body = request(hub, "GET", f"/v1/sessions/{sid}/events", headers={"Origin": EVIL})
    assert status in (401, 403) and b"session" not in body


def test_preflight_from_foreign_origin_is_not_allowed(hub):
    status, headers, _ = request(hub, "OPTIONS", "/v1/sessions", token=False, headers={
        "Origin": EVIL, "Access-Control-Request-Method": "POST"})
    assert not header_values(headers, "Access-Control-Allow-Origin"), (status, headers)
    assert status >= 400


def test_cross_origin_post_is_refused(hub):
    sid = str(uuid.uuid4())
    body = json.dumps({"seq": 0, "k": "session", "t": 0, "p": "observed", "session": sid}).encode()
    status, _, _ = request(hub, "POST", f"/v1/sessions/{sid}/events",
                           headers={"Content-Type": "application/x-ndjson", "Origin": EVIL}, body=body)
    assert status in (401, 403)
    assert hub.session(sid) is None


def test_spoofed_host_header_is_rejected(hub):
    sid = load(hub)
    for host in ("evil.example", f"evil.example:{hub.port}", "127.0.0.1:1"):
        status, _, _ = request(hub, "GET", f"/v1/sessions/{sid}/events", headers={"Host": host})
        assert status in (400, 403, 421), host
    status, _, _ = request(hub, "GET", "/", headers={"Host": "evil.example"})
    assert status in (400, 403, 421)


def test_session_read_requires_the_token(hub):
    sid = load(hub)
    for path in (f"/v1/sessions/{sid}/events", f"/v1/sessions/{sid}/stream", "/v1/sessions", "/v1/health"):
        status, _, _ = request(hub, "GET", path, token=False)
        assert status in (401, 403), path
        status, _, _ = request(hub, "GET", path, token=False, headers={hubmod.TOKEN_HEADER: "wrong"})
        assert status in (401, 403), path


def test_post_requires_the_token(hub):
    sid = str(uuid.uuid4())
    body = json.dumps({"seq": 0, "k": "session", "t": 0, "p": "observed", "session": sid}).encode()
    status, _, _ = request(hub, "POST", f"/v1/sessions/{sid}/events", token=False, body=body)
    assert status in (401, 403)


def test_token_is_128_bits_or_more(hub):
    import base64

    raw = base64.urlsafe_b64decode(hub.token + "=" * (-len(hub.token) % 4))
    assert len(raw) >= 16


# --- hygiene ---------------------------------------------------------------

def test_path_traversal_is_not_served(hub):
    for path in ("/../../pyproject.toml", "/assets/../index.html", "/assets/..%2f..%2fhub.py",
                 "/v1/sessions/../../etc/passwd", "/hub.json"):
        status, _, body = request(hub, "GET", path)
        assert status == 404 or b"[project]" not in body, path


def test_static_text_has_a_single_content_type(hub):
    status, headers, _ = request(hub, "GET", "/index.html", token=False)
    assert status == 200
    assert len(header_values(headers, "Content-Type")) == 1
    assert header_values(headers, "Content-Security-Policy")


def test_no_execution_endpoints(hub):
    for method, path in (("POST", "/v1/run"), ("POST", "/v1/exec"), ("GET", "/v1/file?path=/etc/passwd"),
                         ("POST", "/api/load-trace"), ("GET", "/api/trace")):
        status, _, _ = request(hub, method, path, body=b"{}" if method == "POST" else None)
        assert status == 404, (method, path, status)


def test_session_storage_is_per_user_and_per_session(hub, tmp_path):
    sid = load(hub)
    path = hub.session(sid).path
    assert path is not None and path.name == f"{sid}.avtrace"
    assert Path(tmp_path / "home") in path.parents
    assert path.name != "algoverse-latest-trace.json"
    if os.name == "posix":
        assert (path.parent.stat().st_mode & 0o077) == 0
        assert (path.stat().st_mode & 0o077) == 0


def test_default_data_dir_is_not_a_shared_temp_file(monkeypatch, tmp_path):
    from algoverse.runtime.paths import data_dir

    monkeypatch.delenv("ALGOVERSE_HOME", raising=False)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "lad"))
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg"))
    d = data_dir()
    import tempfile

    assert Path(tempfile.gettempdir()).resolve() not in d.resolve().parents or "Algoverse" in str(d) \
        or "algoverse" in str(d)
    assert d.name.lower() == "algoverse"


# --- lifecycle --------------------------------------------------------------

def _alive(pid: int) -> bool:
    if sys.platform == "win32":
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True).stdout
        return str(pid) in out
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    try:  # zombie (exited, not yet reaped by us) counts as gone
        with open(f"/proc/{pid}/stat") as fh:
            return fh.read().split()[2] != "Z"
    except OSError:
        return True


def test_idle_hub_exits_and_leaves_no_process(tmp_path):
    info = hub_client.ensure_hub(home=tmp_path, idle=5)
    proc = info._proc
    assert proc is not None
    try:
        assert hub_client.health(info)
        t0 = time.monotonic()
        proc.wait(timeout=15)
        waited = time.monotonic() - t0
        time.sleep(max(0.0, 10 - waited))
        assert not _alive(info.pid), "hub still running 10 s after a 5 s idle timeout"
        assert not (tmp_path / "hub.json").exists()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=10)


def test_open_stream_outlives_idle_then_hub_exits(tmp_path):
    """An open SSE connection keeps touching, so the hub outlives its idle timeout.
    The keepalive wait is 10s, so the timeout under test is 15s, the same mechanism
    as the 600s default. After the socket closes, the hub still idle-exits."""
    info = hub_client.ensure_hub(home=tmp_path, idle=15)
    proc = info._proc
    assert proc is not None
    sid = str(uuid.uuid4())
    conn = http.client.HTTPConnection("127.0.0.1", info.port, timeout=30)
    try:
        hub_client.post_lines(info, sid, [
            json.dumps({"seq": 0, "k": "session", "t": 0, "p": "observed", "session": sid}),
            json.dumps({"seq": 1, "k": "session.end", "t": 1, "p": "observed", "outcome": "return",
                        "complete": True, "events": 2, "dropped": 0}),
        ])
        conn.request("GET", f"/v1/sessions/{sid}/stream", headers={
            "Host": f"127.0.0.1:{info.port}", hubmod.TOKEN_HEADER: info.token,
        })
        resp = conn.getresponse()
        assert resp.status == 200
        seen_end = False
        while True:
            line = resp.fp.readline()
            assert line, "stream closed before the end event"
            if line.startswith(b"event: end"):
                seen_end = True
            elif seen_end and line in (b"\n", b"\r\n"):
                break
        time.sleep(18)
        assert hub_client.health(info), "open stream did not keep the hub past a 15s idle timeout"
        resp.close()
        conn.close()
        proc.wait(timeout=40)
        assert not _alive(info.pid), "hub still running after the stream closed and the idle timeout passed"
        assert not (tmp_path / "hub.json").exists()
    finally:
        try:
            conn.close()
        except Exception:  # noqa: S110 - the test is over; the hub process is killed below
            pass
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=10)
