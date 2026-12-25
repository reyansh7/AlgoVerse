"""The hub bounds what it keeps, and a restart reads a recording back as it was written."""
from __future__ import annotations

import http.client
import json
import os
import socket
import threading
import time
import uuid

import pytest

from algoverse.runtime import hub as hubmod


def _serve(tmp_path):
    srv = hubmod.HubServer(("127.0.0.1", 0), home=tmp_path)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


@pytest.fixture
def hub(tmp_path):
    srv = _serve(tmp_path)
    yield srv
    srv.stop()
    srv.server_close()


def _call(srv, method, path, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=10)
    try:
        conn.request(method, path, body=body, headers={hubmod.TOKEN_HEADER: srv.token})
        reply = conn.getresponse()
        return reply.status, reply.read()
    finally:
        conn.close()


def _header(sid, **extra):
    return {"seq": 0, "k": "session", "session": sid, **extra}


def _post(srv, sid, *events, raw: str | None = None):
    body = raw if raw is not None else "".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events)
    return _call(srv, "POST", f"/v1/sessions/{sid}/events", body.encode("utf-8"))


def _events(srv, sid):
    status, data = _call(srv, "GET", f"/v1/sessions/{sid}/events")
    assert status == 200, (status, data)
    return data.decode("utf-8")


def test_a_boolean_is_not_a_sequence_number(hub):
    sid = str(uuid.uuid4())
    assert _post(hub, sid, _header(sid))[0] == 200
    assert _post(hub, sid, {"seq": True, "k": "line"})[0] == 400
    assert _events(hub, sid).count("\n") == 1


def test_a_refused_batch_changes_nothing(hub):
    sid = str(uuid.uuid4())
    assert _post(hub, sid, _header(sid))[0] == 200
    assert _post(hub, sid, {"seq": 1, "k": "session.end"}, {"seq": 7, "k": "line"})[0] == 409
    assert hub.sessions[sid].ended is False


def test_a_carriage_return_inside_a_line_is_refused(hub):
    sid = str(uuid.uuid4())
    assert _post(hub, sid, _header(sid))[0] == 200
    assert _post(hub, sid, raw='{"seq": 1,\r"k": "line"}\n')[0] == 400
    assert _post(hub, sid, raw='{"seq": 1, "k": "line"}\r\n')[0] == 200
    assert "\r" not in _events(hub, sid)


def test_a_restart_splits_a_recording_only_where_it_was_split(tmp_path):
    sid = str(uuid.uuid4())
    first = _serve(tmp_path)
    assert _post(first, sid, _header(sid, entry="a\u2028b\x0cc"))[0] == 200
    written = _events(first, sid)
    first.stop()
    first.server_close()
    second = _serve(tmp_path)
    try:
        assert _events(second, sid) == written
        assert _post(second, sid, {"seq": 1, "k": "session.end"})[0] == 200
    finally:
        second.stop()
        second.server_close()


def test_concurrent_batches_cannot_pass_the_session_cap(hub, monkeypatch):
    sid = str(uuid.uuid4())
    assert _post(hub, sid, _header(sid))[0] == 200
    line = json.dumps({"seq": 1, "k": "line", "pad": "x" * 1000}) + "\n"
    monkeypatch.setattr(hubmod, "MAX_SESSION_BYTES", hub.sessions[sid].bytes + len(line))
    real = hubmod.HubSession.append

    def slow(self, lines):
        time.sleep(0.05)
        real(self, lines)

    monkeypatch.setattr(hubmod.HubSession, "append", slow)
    statuses = []
    threads = [threading.Thread(target=lambda: statuses.append(_post(hub, sid, raw=line)[0])) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert statuses == [200] * 4  # the same batch again is a duplicate, stored once
    assert _events(hub, sid).count("\n") == 2
    assert _post(hub, sid, {"seq": 2, "k": "line"})[0] == 413


def test_only_so_many_sessions_stay_in_memory_and_none_is_lost(hub, monkeypatch):
    monkeypatch.setattr(hubmod, "MAX_SESSIONS", 3)
    sids = [str(uuid.uuid4()) for _ in range(6)]
    for sid in sids:
        assert _post(hub, sid, _header(sid), {"seq": 1, "k": "session.end"})[0] == 200
    assert len(hub.sessions) <= 3
    for sid in sids:
        assert _events(hub, sid).count("\n") == 2
    assert len(hub.sessions) <= 3


def test_running_sessions_are_not_dropped_to_admit_more(hub, monkeypatch):
    monkeypatch.setattr(hubmod, "MAX_SESSIONS", 2)
    running = [str(uuid.uuid4()) for _ in range(2)]
    for sid in running:
        assert _post(hub, sid, _header(sid))[0] == 200
    assert _post(hub, str(uuid.uuid4()), _header("x"))[0] == 429
    for sid in running:
        assert _post(hub, sid, {"seq": 1, "k": "line"})[0] == 200


def test_memory_held_by_all_sessions_together_is_bounded(hub, monkeypatch):
    monkeypatch.setattr(hubmod, "MAX_LIVE_BYTES", 3000)
    first, second = str(uuid.uuid4()), str(uuid.uuid4())
    for sid in (first, second):
        assert _post(hub, sid, _header(sid))[0] == 200
    pad = {"seq": 1, "k": "line", "pad": "x" * 2000}
    assert _post(hub, first, pad)[0] == 200
    assert _post(hub, second, pad)[0] == 413


def test_the_store_stays_capped_while_the_hub_runs(hub, monkeypatch):
    monkeypatch.setattr(hubmod, "STORE_MAX_FILES", 4)
    monkeypatch.setattr(hubmod, "MAX_SESSIONS", 2)
    for _ in range(12):
        sid = str(uuid.uuid4())
        assert _post(hub, sid, _header(sid), {"seq": 1, "k": "session.end"})[0] == 200
    assert len(list(hub.store.glob("*.avtrace"))) <= 5  # the cap, plus the one being made


def test_a_recording_too_large_to_hold_is_not_read(tmp_path, monkeypatch):
    monkeypatch.setattr(hubmod, "MAX_SESSION_BYTES", 1000)
    srv = _serve(tmp_path)
    try:
        sid = str(uuid.uuid4())
        (srv.store / f"{sid}.avtrace").write_bytes(b'{"seq":0}\n' * 200)
        assert _call(srv, "GET", f"/v1/sessions/{sid}/events")[0] == 404
        assert _post(srv, sid, {"seq": 0, "k": "session", "session": sid})[0] == 413
        assert os.path.getsize(srv.store / f"{sid}.avtrace") == 2000
    finally:
        srv.stop()
        srv.server_close()


@pytest.mark.parametrize("token, status", [("wrong", b"401"), (None, b"413")])
def test_a_refusal_arrives_although_a_large_body_is_still_being_sent(hub, monkeypatch, token, status):
    monkeypatch.setattr(hubmod, "MAX_BODY", 100_000)
    body = b"x" * 190_000
    head = (f"POST /v1/sessions/{uuid.uuid4()}/events HTTP/1.1\r\nHost: 127.0.0.1:{hub.port}\r\n"
            f"{hubmod.TOKEN_HEADER}: {token or hub.token}\r\nContent-Length: {len(body)}\r\n\r\n").encode()
    with socket.create_connection(("127.0.0.1", hub.port), timeout=10) as sock:
        sock.sendall(head)
        time.sleep(0.3)
        for start in range(0, len(body), 20_000):
            sock.sendall(body[start:start + 20_000])
            time.sleep(0.01)
        reply = b""
        while chunk := sock.recv(4096):
            reply += chunk
    assert reply.split(b" ", 2)[1] == status, reply[:200]
