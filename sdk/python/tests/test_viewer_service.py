"""Tests for the embedded Visualization Service."""

from __future__ import annotations

import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from algoverse.viewer import service as viewer_service


SAMPLE = {
    "version": "0.1",
    "language": "python",
    "algorithm": "demo",
    "metadata": {"initial": {"array": [3, 1, 2]}},
    "events": [
        {
            "type": "call",
            "timestamp": 1,
            "data": {"frame": "demo"},
        },
        {
            "type": "swap",
            "timestamp": 2,
            "data": {"i": 0, "j": 1},
        },
    ],
}


class ViewerServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        viewer_service._latest_trace = None  # noqa: SLF001
        self._cache_dir = tempfile.mkdtemp()
        self._prev_cache = os.environ.get("ALGOVERSE_TRACE_CACHE")
        os.environ["ALGOVERSE_TRACE_CACHE"] = str(Path(self._cache_dir) / "cache.json")
        self._httpd = viewer_service.ViewerServer(
            ("127.0.0.1", 0),
            viewer_service._ViewerHandler,  # noqa: SLF001
        )
        self._port = self._httpd.server_address[1]
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()

    def tearDown(self) -> None:
        self._httpd.shutdown()
        self._httpd.server_close()
        if self._prev_cache is None:
            os.environ.pop("ALGOVERSE_TRACE_CACHE", None)
        else:
            os.environ["ALGOVERSE_TRACE_CACHE"] = self._prev_cache

    def _get(self, path: str, *, token: bool | None = None):
        url = f"http://127.0.0.1:{self._port}{path}"
        # /api/trace requires the process session token; other routes do not.
        headers = {}
        if token is True or (token is None and path.split("?", 1)[0] == "/api/trace"):
            headers["X-Algoverse-Token"] = viewer_service._session_token  # noqa: SLF001
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=2) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def _post(self, path: str, body: dict):
        url = f"http://127.0.0.1:{self._port}{path}"
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json",
                     "X-Algoverse-Token": viewer_service._session_token},  # noqa: SLF001
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=2) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_health(self) -> None:
        status, payload = self._get("/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])

    def test_load_and_fetch_trace(self) -> None:
        status, payload = self._post("/api/load-trace", {"trace": SAMPLE})
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["url"], "/")

        status, doc = self._get("/api/trace")
        self.assertEqual(status, 200)
        self.assertEqual(doc["algorithm"], "demo")
        self.assertEqual(len(doc["events"]), 2)

    def test_trace_missing_before_load(self) -> None:
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._get("/api/trace")
        self.assertEqual(ctx.exception.code, 404)

    def test_reject_bad_body(self) -> None:
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post("/api/load-trace", {"nope": 1})
        self.assertEqual(ctx.exception.code, 400)

    def test_reject_unknown_event_type(self) -> None:
        bad = {
            **SAMPLE,
            "events": [
                {"type": "explode", "timestamp": 1, "data": {}},
            ],
        }
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post("/api/load-trace", {"trace": bad})
        self.assertEqual(ctx.exception.code, 400)

    def test_reject_oversized_event_list(self) -> None:
        previous = viewer_service.MAX_EVENTS
        viewer_service.MAX_EVENTS = 2
        try:
            too_many = {
                **SAMPLE,
                "events": [
                    {"type": "call", "timestamp": 1, "data": {"frame": "a"}},
                    {"type": "call", "timestamp": 2, "data": {"frame": "b"}},
                    {"type": "call", "timestamp": 3, "data": {"frame": "c"}},
                ],
            }
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                self._post("/api/load-trace", {"trace": too_many})
            self.assertEqual(ctx.exception.code, 413)
        finally:
            viewer_service.MAX_EVENTS = previous

    def test_restarted_viewer_serves_last_trace(self) -> None:
        """A viewer that restarts must still answer the browser's poll."""
        self._post("/api/load-trace", {"trace": SAMPLE})
        viewer_service._latest_trace = None  # noqa: SLF001 — simulate a fresh process

        status, doc = self._get("/api/trace")
        self.assertEqual(status, 200)
        self.assertEqual(doc["algorithm"], "demo")

    def test_port_cannot_be_hijacked_by_second_listener(self) -> None:
        """Two viewers on one port split pushes from polls; the bind must fail."""
        port = self._httpd.server_address[1]
        with self.assertRaises(OSError):
            duplicate = viewer_service.ViewerServer(
                ("127.0.0.1", port),
                BaseHTTPRequestHandler,
            )
            duplicate.server_close()

    def test_index_served(self) -> None:
        url = f"http://127.0.0.1:{self._port}/"
        with urllib.request.urlopen(url, timeout=2) as resp:
            self.assertEqual(resp.status, 200)
            html = resp.read().decode("utf-8")
        self.assertIn("AlgoVerse", html)
        self.assertIn("player.js", html)


if __name__ == "__main__":
    unittest.main()
