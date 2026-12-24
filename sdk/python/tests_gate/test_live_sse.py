"""M2 live streaming (roadmap AC3): SSE resume without loss/duplicates; events
reach the hub while the traced program is still running."""

from __future__ import annotations

import http.client
import json
import threading
import time
import uuid
from pathlib import Path

import pytest

from algoverse.runtime import hub as hubmod
from algoverse.runtime import hub_client

pytestmark = pytest.mark.live


@pytest.fixture
def hub(tmp_path):
    srv = hubmod.HubServer(("127.0.0.1", 0), idle_timeout=600, home=tmp_path)
    t = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    t.start()
    try:
        yield srv
    finally:
        srv.stop()
        t.join(timeout=5)
        srv.server_close()


def _post(srv, sid, events):
    info = hub_client.HubInfo(srv.port, srv.token, 0)
    hub_client.post_lines(info, sid, [json.dumps(e) for e in events])


def _sse(srv, sid, last_id=None, max_events=10_000, stop_after=None, timeout=10):
    conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=timeout)
    headers = {"Host": f"127.0.0.1:{srv.port}", hubmod.TOKEN_HEADER: srv.token}
    if last_id is not None:
        headers["Last-Event-ID"] = str(last_id)
    conn.request("GET", f"/v1/sessions/{sid}/stream", headers=headers)
    resp = conn.getresponse()
    assert resp.status == 200
    content_type = resp.getheader("Content-Type")
    assert content_type is not None
    assert content_type.startswith("text/event-stream")
    got: list[dict]
    got, cur_id, ended = [], None, False
    buf = b""
    while len(got) < max_events and (stop_after is None or len(got) < stop_after):
        chunk = resp.fp.readline()
        if not chunk:
            break
        line = chunk.rstrip(b"\r\n")
        if line.startswith(b"id: "):
            cur_id = int(line[4:])
        elif line.startswith(b"data: "):
            buf = line[6:]
        elif line.startswith(b"event: end"):
            ended = True
        elif line == b"" and ended:
            break
        elif line == b"" and buf:
            ev = json.loads(buf)
            assert ev["seq"] == cur_id
            got.append(ev)
            buf = b""
    conn.close()
    return got, ended


def _events(sid, n, start=0):
    out = []
    for i in range(start, start + n):
        if i == 0:
            out.append({"seq": 0, "k": "session", "t": 0, "p": "observed", "session": sid})
        else:
            out.append({"seq": i, "k": "line", "t": i, "p": "observed", "lane": 0, "fr": 1, "loc": {"f": 1, "l": i}})
    return out


def test_last_event_id_resumes_without_loss_or_duplicates(hub):
    sid = str(uuid.uuid4())
    _post(hub, sid, _events(sid, 50))
    first, _ = _sse(hub, sid, stop_after=20)
    assert [e["seq"] for e in first] == list(range(20))
    # producer continues while the client is disconnected
    _post(hub, sid, _events(sid, 30, start=50))
    _post(hub, sid, [{"seq": 80, "k": "session.end", "t": 80, "p": "observed", "outcome": "return",
                      "complete": True, "events": 81, "dropped": 0}])
    rest, ended = _sse(hub, sid, last_id=first[-1]["seq"])
    assert ended
    seqs = [e["seq"] for e in first] + [e["seq"] for e in rest]
    assert seqs == list(range(81)), "loss or duplicates across reconnect"


def test_retried_batches_are_idempotent_and_gaps_rejected(hub):
    sid = str(uuid.uuid4())
    _post(hub, sid, _events(sid, 10))
    _post(hub, sid, _events(sid, 10))  # exact retry
    assert len(hub.session(sid).lines) == 10
    with pytest.raises(RuntimeError, match="409"):
        _post(hub, sid, _events(sid, 5, start=12))


def _sort_with_pause(a, gate: Path, marker: Path):
    for i in range(len(a)):
        for j in range(len(a) - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
        if i == 0:
            marker.write_text("paused", encoding="utf-8")
            deadline = time.monotonic() + 20
            while not gate.exists() and time.monotonic() < deadline:
                time.sleep(0.02)
    return a


def test_events_reach_the_hub_before_the_program_returns(tmp_path, monkeypatch):
    """Real producer + real hub child: an SSE client receives step >= 1 (a mutation)
    while the traced function is still paused inside its own loop."""
    from algoverse import trace

    monkeypatch.setenv("ALGOVERSE_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ALGOVERSE_HUB_IDLE", "20")
    gate, marker = tmp_path / "gate", tmp_path / "marker"
    data = [5, 4, 3, 2, 1]
    result: dict = {}

    def run():
        result["value"] = trace(open=False, live=True)(_sort_with_pause)(data, gate, marker)
        result["returned"] = True

    worker = threading.Thread(target=run)
    worker.start()
    info = None
    try:
        deadline = time.monotonic() + 20
        hub_json = tmp_path / "home" / "hub.json"
        while not (marker.exists() and hub_json.exists()) and time.monotonic() < deadline:
            time.sleep(0.02)
        state = json.loads(hub_json.read_text())
        info = hub_client.HubInfo(state["port"], state["token"], state["pid"])
        srv = type("S", (), {"port": info.port, "token": info.token})
        sid = None
        while sid is None and time.monotonic() < deadline:
            _, body = hub_client._request(info, "GET", "/v1/sessions")
            ready = [s for s in json.loads(body)["sessions"] if s["events"] > 0]
            sid = ready[0]["id"] if ready else None
            time.sleep(0.02)
        assert sid
        got: list = []
        while time.monotonic() < deadline and not any(e["k"] == "obj.mut" for e in got):
            got, _ = _sse(srv, sid, stop_after=len(got) + 1, timeout=5)
        assert any(e["k"] == "obj.mut" for e in got)
        assert "returned" not in result, "program returned before the client saw step >= 1"
        assert not gate.exists()
    finally:
        gate.write_text("go", encoding="utf-8")
        worker.join(timeout=30)
        assert result.get("value") is data and data == [1, 2, 3, 4, 5]
        from algoverse import trace as _t

        assert _t.last.wait_live(10)
        if info is not None:
            _kill(info.pid)


def _kill(pid: int) -> None:
    import os
    import signal
    import subprocess
    import sys

    if sys.platform == "win32":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
