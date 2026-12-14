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
