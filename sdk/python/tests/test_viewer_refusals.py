"""The legacy viewer answers a refused request before the connection goes, and reads only so much.

Closing a socket with unread bytes resets it on Windows, so a refused client got
``ConnectionAbortedError`` instead of the 403, now and then.
"""
from __future__ import annotations

import http.client
import json
import socket
import subprocess
import threading
import time
import urllib.parse
from pathlib import Path

import pytest

from algoverse.viewer import service

TRACE = {"version": "0.1", "algorithm": "demo", "events": []}


@pytest.fixture
def server(tmp_path, monkeypatch):
    monkeypatch.setenv("ALGOVERSE_TRACE_CACHE", str(tmp_path / "cache.json"))
    monkeypatch.setattr(service, "_latest_trace", None)
    httpd = service.ViewerServer(("127.0.0.1", 0), service._ViewerHandler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield httpd.server_address[1]
    httpd.shutdown()
    httpd.server_close()


def _head(port: int, length: int, extra: str = "") -> bytes:
    return (f"POST {service._LOAD_PATH} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {length}\r\n{extra}\r\n").encode()


@pytest.mark.parametrize("path_extra, status", [
    ("Origin: http://localhost:5999\r\n", b"403"),
    ("Origin: http://evil.example\r\n", b"403"),
    ("", b"401"),
])
def test_a_refusal_arrives_although_the_body_is_still_being_sent(server, path_extra, status):
    """The body is sent only after the server has had time to answer and close."""
    body = b"x" * 200_000
    with socket.create_connection(("127.0.0.1", server), timeout=10) as sock:
        sock.sendall(_head(server, len(body), path_extra))
        time.sleep(0.3)
        for start in range(0, len(body), 20_000):
            sock.sendall(body[start:start + 20_000])
            time.sleep(0.01)
        reply = b""
        while chunk := sock.recv(4096):
            reply += chunk
    assert reply.split(b" ", 2)[1] == status, reply[:200]


def test_an_endless_body_is_not_read_to_the_end(server):
    chunk = b"x" * 262_144
    started = time.monotonic()
    sent = 0
    with socket.create_connection(("127.0.0.1", server), timeout=20) as sock:
        sock.sendall(_head(server, 10**12, "Origin: http://evil.example\r\n"))
        with pytest.raises(OSError):
            for _ in range(400):  # 100 MiB
                sock.sendall(chunk)
                sent += len(chunk)
    assert sent < 40 * 2**20
    assert time.monotonic() - started < 20


def _request(port: int, method: str, path: str, *, headers=None, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        reply = conn.getresponse()
        return reply.status, dict(reply.getheaders()), reply.read()
    finally:
        conn.close()


@pytest.mark.parametrize("token", [None, "wrong"])
def test_loading_a_trace_needs_the_session_token(server, token):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["X-Algoverse-Token"] = token
    status, _, _ = _request(server, "POST", service._LOAD_PATH, headers=headers,
                            body=json.dumps({"trace": TRACE}))
    assert status == 401
    assert service._latest_trace is None


def test_push_trace_sends_the_token_of_the_running_viewer(server, monkeypatch):
    secret = service._secret_file(server)
    service.write_private_file(secret, service._session_token.encode("ascii"))
    monkeypatch.setattr(service, "ensure_viewer", lambda port: "")
    try:
        assert "/#token=" in service.push_trace(TRACE, port=server)
    finally:
        secret.unlink(missing_ok=True)
    assert service._latest_trace == TRACE


@pytest.mark.parametrize("path", ["/", "/player.js", "/health", "/api/trace"])
def test_every_answer_carries_the_security_headers_and_no_cors(server, path):
    _, headers, _ = _request(server, "GET", path, headers={"Origin": "http://localhost:5999"})
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["Cache-Control"] == "no-store"
    assert "script-src 'self'" in headers["Content-Security-Policy"]
    assert "Access-Control-Allow-Origin" not in headers


def test_the_public_api_with_a_spawned_viewer(tmp_path, monkeypatch):
    """``ensure_viewer`` + ``push_trace`` against a real viewer process, read back as the player reads it."""
    monkeypatch.setenv("ALGOVERSE_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ALGOVERSE_TRACE_CACHE", str(tmp_path / "cache.json"))
    monkeypatch.setenv("PYTHONPATH", str(Path(__file__).resolve().parents[1]))
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    started = []
    real = subprocess.Popen

    def spawn(*args, **kwargs):
        started.append(real(*args, **kwargs))
        return started[-1]

    monkeypatch.setattr(service.subprocess, "Popen", spawn)
    try:
        url = urllib.parse.urlsplit(service.push_trace(TRACE, port=port))
        assert (url.hostname, url.port, url.path) == ("127.0.0.1", port, "/")
        token = urllib.parse.parse_qs(url.fragment)["token"][0]
        status, _, body = _request(port, "GET", "/api/trace", headers={"X-Algoverse-Token": token})
        assert status == 200 and json.loads(body) == TRACE
        service.push_trace({**TRACE, "algorithm": "second"}, port=port)
        assert len(started) == 1  # the running viewer is used again
        _, _, player = _request(port, "GET", "/player.js")
        assert b'"X-Algoverse-Token":new URLSearchParams(location.hash.slice(1)).get("token")' in player
    finally:
        for process in started:
            process.terminate()
            process.wait(10)


def test_binding_the_viewer_does_not_look_up_a_host_name(monkeypatch):
    """``HTTPServer`` does when it binds; on macOS that can outlast the wait for the viewer to start."""
    def lookup(*_):
        raise AssertionError("socket.getfqdn was called")

    monkeypatch.setattr(socket, "getfqdn", lookup)
    server = service.ViewerServer(("127.0.0.1", 0), service._ViewerHandler)
    try:
        assert (server.server_name, server.server_port) == server.server_address[:2]
    finally:
        server.server_close()
