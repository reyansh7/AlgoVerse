"""The hub proves it is the hub, and the browser is never given the token."""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from algoverse.runtime import hub as hubmod
from algoverse.runtime import hub_client


def _serve(server):
    threading.Thread(target=server.serve_forever, daemon=True).start()


def test_an_impostor_on_the_old_port_is_never_sent_the_token():
    seen: list[str] = []

    class Impostor(BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append(str(self.headers))
            body = json.dumps({"ok": True, "protocol": hubmod.HUB_PROTOCOL, "proof": "0" * 64}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Impostor)
    _serve(server)
    try:
        stale = hub_client.HubInfo(server.server_address[1], "secret-token-of-a-dead-hub", 1)
        assert hub_client.health(stale) is False
    finally:
        server.shutdown()
        server.server_close()
    assert seen and not [h for h in seen if "secret-token" in h]


def test_a_launch_url_holds_a_code_that_works_once(tmp_path):
    srv = hubmod.serve(0, 60, tmp_path, state_file=False)
    _serve(srv)
    try:
        info = hub_client.HubInfo(srv.port, srv.token, 0)
        assert hub_client.health(info) is True
        url = hub_client.launch_url(info.studio_url("abc"))
        assert srv.token not in url and "&code=" in url and "#session=abc" in url
        code = url.split("&code=")[1]
        assert hub_client.redeem(srv.port, code) == srv.token
        assert hub_client.redeem(srv.port, code) is None
        assert hub_client.redeem(srv.port, "made-up") is None
    finally:
        srv.shutdown()
        srv.server_close()


PROC_NET_TCP = """  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1 1
   1: 0100007F:C001 0100007F:1F90 01 00000000:00000000 00:00000000 00000000  1001        0 2 1
   2: 0100007F:C002 0100007F:1F90 01 00000000:00000000 00:00000000 00000000  1000        0 3 1
"""


def test_the_owner_of_a_connection_is_read_from_the_kernel_table(tmp_path):
    table = tmp_path / "tcp"
    table.write_text(PROC_NET_TCP, encoding="ascii")
    assert hubmod.peer_uid(0xC001, 0x1F90, table) == 1001  # another user
    assert hubmod.peer_uid(0xC002, 0x1F90, table) == 1000
    assert hubmod.peer_uid(0xC003, 0x1F90, table) is None  # not from here: a WSL or container relay
    assert hubmod.peer_uid(0xC001, 0x1F90, tmp_path / "absent") is None


def test_another_user_cannot_redeem_a_launch_code(tmp_path, monkeypatch):
    monkeypatch.setattr(hubmod.os, "getuid", lambda: 1000, raising=False)
    srv = hubmod.serve(0, 60, tmp_path, state_file=False)
    _serve(srv)
    try:
        info = hub_client.HubInfo(srv.port, srv.token, 0)
        code = hub_client.launch_url(info.studio_url("abc")).split("&code=")[1]
        monkeypatch.setattr(hubmod, "peer_uid", lambda *a: 1001)
        assert hub_client.redeem(srv.port, code) is None
        monkeypatch.setattr(hubmod, "peer_uid", lambda *a: 1000)
        assert hub_client.redeem(srv.port, code) == srv.token  # the refusal did not spend it
    finally:
        srv.shutdown()
        srv.server_close()
