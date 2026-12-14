"""Another local program on a fixed port, and characters cmd.exe would run."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from algoverse.adapters import processes
from algoverse.viewer import service


def test_the_old_viewer_is_not_whatever_answers_its_port(tmp_path, monkeypatch):
    monkeypatch.setenv("ALGOVERSE_HOME", str(tmp_path))

    class Impostor(BaseHTTPRequestHandler):
        def do_GET(self):
            body = json.dumps({"ok": True, "proof": "0" * 64}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Impostor)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert service.is_viewer_alive(server.server_address[1]) is False
    finally:
        server.shutdown()
        server.server_close()


@pytest.mark.skipif(os.name != "nt", reason="cmd.exe runs batch files only on Windows")
@pytest.mark.parametrize("argument", ["a&calc", "x|more", "%PATH%", 'say"&calc'])
def test_a_batch_tool_is_not_given_what_cmd_would_run(tmp_path, argument):
    tool = tmp_path / "tool.cmd"
    tool.write_text("@echo off\n", encoding="ascii")
    with pytest.raises(OSError, match="cmd.exe"):
        processes.spawn([str(tool), argument])


@pytest.mark.skipif(os.name != "nt", reason="cmd.exe runs batch files only on Windows")
def test_a_batch_tool_still_takes_ordinary_and_quoted_arguments(tmp_path):
    tool = tmp_path / "tool.cmd"
    tool.write_text("@echo off\n", encoding="ascii")
    proc = processes.spawn([str(tool), "plain", "R & D folder"], stdout=subprocess.PIPE)
    proc.communicate(timeout=20)
    assert proc.returncode == 0


@pytest.mark.skipif(sys.platform != "win32", reason="Windows socket option")
def test_the_hub_port_cannot_be_shared():
    import socket

    from algoverse.runtime.hub import HubServer

    server = HubServer(("127.0.0.1", 0), persist=False)
    assert server.socket.getsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE)
    other = socket.socket()
    other.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        with pytest.raises(OSError):
            other.bind(("127.0.0.1", server.server_address[1]))
    finally:
        other.close()
        server.server_close()
