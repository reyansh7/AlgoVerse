"""RELEASE GATE: local server security contract, run against the CURRENT viewer.

Every test starts the existing ``ViewerServer`` IN-PROCESS on 127.0.0.1 with
an ephemeral port and shuts it down in the fixture's ``finally`` block. No
detached process is spawned: ``ensure_viewer`` is exercised with
``subprocess.Popen`` replaced by a recorder. The trace cache is redirected to
a per-test temp file. Nothing binds beyond loopback.

Contract source: ADR-0004 (docs/architecture/adr/0004-local-hub-sse-security.md).
Expected failures at M1 map to audit ids R18-R22.
"""

from __future__ import annotations

import http.client
import json
import threading

import pytest

from algoverse.viewer import service

pytestmark = pytest.mark.security

EVIL = "https://evil.example"
SAMPLE = {
    "version": "0.1",
    "language": "python",
    "algorithm": "demo",
    "metadata": {"initial": {"array": [2, 1]}},
    "events": [{"type": "swap", "timestamp": 1, "data": {"i": 0, "j": 1}}],
}


@pytest.fixture
def server():
    service._latest_trace = None  # noqa: SLF001
    httpd = service.ViewerServer(("127.0.0.1", 0), service._ViewerHandler)  # noqa: SLF001
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield httpd
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)
        service._latest_trace = None  # noqa: SLF001


def request(httpd, method, path, *, headers=None, body=None):
    host, port = httpd.server_address[:2]
    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        hdrs = {"Host": f"127.0.0.1:{port}"}
        hdrs.update(headers or {})
        for k, v in hdrs.items():
            conn.putheader(k, v)
        if body is not None:
            conn.putheader("Content-Length", str(len(body)))
        conn.endheaders(body)
        resp = conn.getresponse()
        data = resp.read()
        return resp.status, resp.getheaders(), data
    finally:
        conn.close()


def load(httpd):
    body = json.dumps({"trace": SAMPLE}).encode()
    status, _, _ = request(httpd, "POST", "/api/load-trace",
                           headers={"Content-Type": "application/json",
                                    "X-Algoverse-Token": service._session_token}, body=body)
    assert status == 200


def header_values(headers, name):
    return [v for k, v in headers if k.lower() == name.lower()]


# --- bind address and ownership -------------------------------------------

def test_in_process_server_binds_loopback_only(server):
    assert server.server_address[0] == "127.0.0.1"


def test_cli_default_bind_is_loopback():
    from algoverse.viewer import __main__ as cli

    captured = {}
    orig = cli.serve_forever
    cli.serve_forever = lambda **kw: captured.update(kw)
    try:
        cli.main(["--port", "0"])
    finally:
        cli.serve_forever = orig
    assert captured["host"] == "127.0.0.1"


def test_ensure_viewer_spawn_is_loopback_and_owned(monkeypatch):
    """The spawn must bind loopback (passes) and must not be an orphan (R19)."""
    calls = []

    class FakePopen:
        def __init__(self, args, **kwargs):
            calls.append((args, kwargs))

    monkeypatch.setattr(service.subprocess, "Popen", FakePopen)
    monkeypatch.setattr(service, "is_viewer_alive", lambda *a, **k: False)
    monkeypatch.setattr(service, "wait_for_viewer", lambda *a, **k: True)
    service.ensure_viewer(port=0)
    (args, kwargs), = calls
    assert args[args.index("--host") + 1] == "127.0.0.1"
    detached = getattr(service.subprocess, "DETACHED_PROCESS", 0)
    owned = not (kwargs.get("creationflags", 0) & detached) and not kwargs.get("start_new_session")
    assert owned, "viewer is spawned detached with no lifecycle owner or idle shutdown"


# --- cross-origin and DNS rebinding ----------------------------------------

def test_trace_read_has_no_wildcard_cors(server):
    load(server)
    status, headers, _ = request(server, "GET", "/api/trace", headers={"Origin": EVIL})
    assert "*" not in header_values(headers, "Access-Control-Allow-Origin"), status


def test_cross_origin_trace_read_is_refused(server):
    load(server)
    status, _, _ = request(server, "GET", "/api/trace", headers={"Origin": EVIL})
    assert status in (401, 403)


def test_preflight_from_foreign_origin_is_not_allowed(server):
    status, headers, _ = request(server, "OPTIONS", "/api/load-trace", headers={
        "Origin": EVIL, "Access-Control-Request-Method": "POST"})
    allowed = header_values(headers, "Access-Control-Allow-Origin")
    assert not set(allowed) & {"*", EVIL}, (status, allowed)


def test_cross_origin_post_is_refused(server):
    body = json.dumps({"trace": SAMPLE}).encode()
    status, _, _ = request(server, "POST", "/api/load-trace",
                           headers={"Content-Type": "application/json", "Origin": EVIL}, body=body)
    assert status in (401, 403)


def test_spoofed_host_header_is_rejected(server):
    load(server)
    status, _, _ = request(server, "GET", "/api/trace", headers={"Host": "evil.example"})
    assert status in (400, 403, 421)


def test_trace_read_requires_a_session_token(server):
    load(server)
    status, _, _ = request(server, "GET", "/api/trace")
    assert status in (401, 403)


# --- hygiene ---------------------------------------------------------------

def test_path_traversal_is_not_served(server):
    status, _, body = request(server, "GET", "/../../pyproject.toml")
    assert status == 404 or b"[project]" not in body


def test_static_text_has_a_single_content_type(server):
    status, headers, _ = request(server, "GET", "/index.html")
    assert status == 200
    assert len(header_values(headers, "Content-Type")) == 1, header_values(headers, "Content-Type")


def test_trace_cache_is_not_a_fixed_shared_file(monkeypatch):
    """R22: one fixed filename in the temp dir is shared by every session/user."""
    monkeypatch.delenv("ALGOVERSE_TRACE_CACHE", raising=False)
    path = service.trace_cache_path()
    assert path.name != "algoverse-latest-trace.json", str(path)
