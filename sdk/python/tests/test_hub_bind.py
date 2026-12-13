"""The hub binds loopback without a reverse DNS lookup, which can take tens of seconds on macOS."""
from __future__ import annotations

import socket

from algoverse.runtime.hub import HubServer


def test_starting_the_hub_looks_up_no_host_name(monkeypatch):
    def lookup(*_args):
        raise AssertionError("the hub asked for its host name")

    monkeypatch.setattr(socket, "getfqdn", lookup)
    server = HubServer(("127.0.0.1", 0))
    try:
        assert server.server_name == "127.0.0.1" and server.server_port == server.port
    finally:
        server.server_close()
