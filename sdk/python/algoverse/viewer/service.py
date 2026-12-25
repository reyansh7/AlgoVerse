"""
Lightweight Visualization Service (stdlib only).

Endpoints:
  GET  /health          → {"ok": true}
  GET  /api/trace       → latest TraceDocument JSON (or 404)
  POST /api/load-trace  → body {"trace": {...}} stores + returns {"ok": true, "url": "/"}; needs the token
  GET  /                → embedded player (viewer/dist)
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

from ..runtime.hub import bind_loopback, linger
from ..runtime.paths import data_dir, write_private_file

DEFAULT_PORT = 3210
_HEALTH_PATH = "/health"
_LOAD_PATH = "/api/load-trace"
_TRACE_PATH = "/api/trace"

# Caps for untrusted POST /api/load-trace bodies.
MAX_BODY_BYTES = 2_000_000
MAX_EVENTS = 50_000
# What is still read of a refused request, so that the refusal reaches its sender.
_DRAIN_BYTES = 4 * MAX_BODY_BYTES
_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
_KNOWN_EVENT_TYPES = frozenset(
    {
        "assign",
        "write",
        "compare",
        "swap",
        "call",
        "return",
        "line",
        "highlight",
        "node",
        "edge",
        "link",
        "focus",
        "struct",
        # Trace v0.3
        "error",
        "program.start",
        "program.end",
        "branch",
        "loop.enter",
        "loop.iteration",
        "loop.exit",
        "break",
        "continue",
        "scope.enter",
        "scope.exit",
        "variable.read",
        "variable.delete",
        "index.read",
        "semantic",
    }
)
_SUPPORTED_VERSIONS = frozenset({"0.1", "0.2", "0.3"})
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1", "[::1]"})

# Process-local latest trace (server process only).
_latest_trace: Optional[dict[str, Any]] = None
_latest_lock = threading.Lock()

# Required on GET /api/trace. Override with ALGOVERSE_VIEWER_TOKEN for a
# known local token; otherwise a process-unique secret is generated.
_session_token = (os.environ.get("ALGOVERSE_VIEWER_TOKEN") or "").strip() or secrets.token_urlsafe(24)


def _host_name(host_header: str) -> str:
    host = (host_header or "").strip().lower()
    if not host:
        return ""
    if host.startswith("["):
        end = host.find("]")
        return host[: end + 1] if end != -1 else host
    # hostname:port — but not IPv6 without brackets (those use many colons)
    if host.count(":") == 1:
        return host.split(":", 1)[0]
    return host


def _is_loopback_host(host_header: str) -> bool:
    return _host_name(host_header) in _LOOPBACK_HOSTS


def _is_loopback_origin(origin: str) -> bool:
    try:
        parsed = urlparse(origin)
    except ValueError:
        return False
    host = (parsed.hostname or "").lower()
    return parsed.scheme in {"http", "https"} and host in {"127.0.0.1", "localhost", "::1"}


def _request_token(handler: SimpleHTTPRequestHandler) -> str:
    auth = handler.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    explicit = handler.headers.get("X-Algoverse-Token") or ""
    if explicit.strip():
        return explicit.strip()
    query = urlparse(handler.path).query
    vals = parse_qs(query).get("token") or []
    return vals[0] if vals else ""


def trace_cache_path() -> Path:
    """Where the latest trace is mirrored so a restarted viewer can still serve it.

    The path is process-unique. A fixed shared name would let one run clobber
    or read another user's trace in a shared temp directory.
    """
    override = os.environ.get("ALGOVERSE_TRACE_CACHE")
    if override:
        return Path(override)
    return Path(tempfile.gettempdir()) / f"algoverse-trace-{os.getpid()}.json"


def _write_trace_cache(trace: dict[str, Any]) -> None:
    """Mirror the trace to disk. Never fails the request for a cache miss."""
    path = trace_cache_path()
    try:
        # A new private file: a name others can guess could be a link to anything.
        handle, tmp = tempfile.mkstemp(prefix="algoverse-", suffix=".part", dir=path.parent)
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(json.dumps(trace))
        os.replace(tmp, path)
    except OSError:
        pass


def _read_trace_cache() -> Optional[dict[str, Any]]:
    """The trace a viewer before this one mirrored, when a cache file was named for them.

    The default name is never read: it holds only this process's number, so what is there
    before this process writes it was put there by someone else.
    """
    if not os.environ.get("ALGOVERSE_TRACE_CACHE"):
        return None
    try:
        raw = trace_cache_path().read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        doc = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return doc if isinstance(doc, dict) else None


def validate_trace_payload(
    trace: Any,
    *,
    body_bytes: int,
) -> Optional[tuple[int, str]]:
    """Return (status, error) if the payload is rejected, else None."""
    if body_bytes > MAX_BODY_BYTES:
        return 413, f"trace body exceeds {MAX_BODY_BYTES} bytes"
    if not isinstance(trace, dict):
        return 400, 'body must be {"trace": {...}}'
    if trace.get("version") not in _SUPPORTED_VERSIONS:
        return 400, "not a Trace v0.1/v0.2/v0.3 document"
    events = trace.get("events")
    if not isinstance(events, list):
        return 400, "events must be an array"
    if len(events) > MAX_EVENTS:
        return 413, f"event count exceeds {MAX_EVENTS}"
    for i, event in enumerate(events):
        if not isinstance(event, dict):
            return 400, f"events[{i}] must be an object"
        if event.get("type") not in _KNOWN_EVENT_TYPES:
            return 400, f"events[{i}].type is unknown"
        if "timestamp" not in event:
            return 400, f"events[{i}] missing timestamp"
        data = event.get("data")
        if data is not None and not isinstance(data, dict):
            return 400, f"events[{i}].data must be an object"
    return None


def viewer_dist_dir() -> Path:
    return Path(__file__).resolve().parent / "dist"


def viewer_base_url(port: int = DEFAULT_PORT) -> str:
    return f"http://127.0.0.1:{port}"


def _health_url(port: int) -> str:
    return f"{viewer_base_url(port)}{_HEALTH_PATH}"


def _secret_file(port: int) -> Path:
    return data_dir() / f"viewer-{port}.secret"


def _proof(secret: str, nonce: str) -> str:
    return hmac.new(secret.encode(), nonce.encode("utf-8", "replace"), hashlib.sha256).hexdigest()


def is_viewer_alive(port: int = DEFAULT_PORT, *, timeout: float = 0.4) -> bool:
    """Whether our viewer serves ``port``: any local program can listen on a fixed one."""
    try:
        secret = _secret_file(port).read_text(encoding="ascii")
        nonce = secrets.token_urlsafe(24)
        with urllib.request.urlopen(f"{_health_url(port)}?nonce={nonce}", timeout=timeout) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return bool(data.get("ok")) and hmac.compare_digest(
                str(data.get("proof")).encode(), _proof(secret, nonce).encode())
    except (urllib.error.URLError, TimeoutError, ValueError, AttributeError, OSError):
        return False


def wait_for_viewer(port: int = DEFAULT_PORT, *, timeout: float = 12.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if is_viewer_alive(port):
            return True
        time.sleep(0.15)
    return False


def ensure_viewer(port: int = DEFAULT_PORT) -> str:
    """Return base URL of a running viewer, starting one if needed."""
    if is_viewer_alive(port):
        return viewer_base_url(port)

    env = os.environ.copy()
    env["ALGOVERSE_VIEWER_PORT"] = str(port)
    # Stay in the parent's process group so the viewer is owned: a detached
    # process (DETACHED_PROCESS / start_new_session) would outlive the caller
    # with no idle shutdown.
    subprocess.Popen(
        [
            sys.executable,
            "-P",
            "-m",
            "algoverse.viewer",
            "--port",
            str(port),
            "--host",
            "127.0.0.1",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        env=env,
    )

    if not wait_for_viewer(port):
        raise RuntimeError(
            f"Visualization Service failed to start on port {port}. "
            f"Try: python -m algoverse.viewer --port {port}"
        )
    return viewer_base_url(port)


def push_trace(trace: dict[str, Any], port: int = DEFAULT_PORT) -> str:
    """POST TraceDocument to the viewer. Returns the player URL, which carries the viewer's token."""
    ensure_viewer(port)
    body = json.dumps({"trace": trace}).encode("utf-8")
    req = urllib.request.Request(
        f"{viewer_base_url(port)}{_LOAD_PATH}",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    # Readable by this user only; written by the viewer that owns the port.
    token = _secret_file(port).read_text(encoding="ascii")
    req.add_header("X-Algoverse-Token", token)
    with urllib.request.urlopen(req, timeout=5.0) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    path = str(payload.get("url") or "/")
    if not path.startswith("/") or path.startswith("//"):  # anything else could leave this machine
        path = "/"
    # The player reads the token from the fragment, which is never sent in a request.
    return f"{viewer_base_url(port)}{path}#token={token}"


def try_open_viewer(
    trace: dict[str, Any],
    *,
    port: int = DEFAULT_PORT,
    open_browser: bool = True,
    opened: list[str] | None = None,
) -> bool:
    """Write the trace as one offline page and optionally open it in the browser.

    No server is started: the page holds the recording, so nothing else can
    read or replace it. ``port`` is accepted for compatibility.

    Returns True on success. Never raises for UX paths — prints a tip instead.
    """
    try:
        from ..standalone import export_standalone_html

        page = Path(tempfile.mkdtemp(prefix="algoverse-view-")) / "trace.html"
        page.write_text(export_standalone_html(json.dumps(trace), title=str(trace.get("algorithm") or "Algoverse"),
                                               theme="dark"), encoding="utf-8")
        url = page.as_uri()
        if opened is not None:
            opened.append(url)
        print("Launching AlgoVerse...", flush=True)
        print(f"[algoverse] Player available at:\n{url}", flush=True)
        if open_browser:
            print("Opening browser...", flush=True)
            webbrowser.open(url)
        return True
    except Exception as e:  # noqa: BLE001 — never fail the algorithm for viewer UX
        print(
            f"[algoverse] tip: could not launch Visualization Service ({e}). "
            f"Trace is still available on the decorated function as .last_trace",
            flush=True,
        )
        return False


class _ViewerHandler(SimpleHTTPRequestHandler):
    """Serve dist/ plus health / load-trace / trace API."""

    def __init__(self, *args: Any, directory: Optional[str] = None, **kwargs: Any) -> None:
        dist = viewer_dist_dir()
        super().__init__(*args, directory=str(dist), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
        # Quiet by default — algorithm runs should not spam access logs.
        if os.environ.get("ALGOVERSE_VIEWER_VERBOSE", "").strip():
            super().log_message(format, *args)

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", _CSP)
        super().end_headers()

    def _refuse(self, code: int, message: str) -> None:
        """Answer an error, then read (a bounded amount of) what the client is still sending."""
        self.close_connection = True
        self._send_json(code, {"ok": False, "error": message})
        linger(self, _DRAIN_BYTES)

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _forbid_untrusted(self, *, require_token: bool = False) -> bool:
        """Send an error and return True when the request must stop."""
        host = self.headers.get("Host", "")
        if not _is_loopback_host(host):
            self._refuse(403, "invalid host")
            return True
        origin = self.headers.get("Origin")
        if origin and not _is_loopback_origin(origin):
            self._refuse(403, "origin not allowed")
            return True
        if require_token and not hmac.compare_digest(
                _request_token(self).encode("utf-8", "replace"), _session_token.encode("utf-8", "replace")):
            self._refuse(401, "token required")
            return True
        return False

    def send_head(self):
        """Override to add charset to text-based responses."""
        path = self.translate_path(self.path)
        try:
            f = open(path, "rb")
        except OSError:
            self.send_error(404, "File not found")
            return None
        
        try:
            fs = os.fstat(f.fileno())
            content_type = self.guess_type(path)
            if content_type and content_type.startswith("text/") and "charset=" not in content_type:
                content_type = f"{content_type}; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(fs.st_size))
            self.send_header("Last-Modified", self.date_time_string(fs.st_mtime))
            self.end_headers()
            return f
        except OSError:
            f.close()
            raise

    def do_GET(self) -> None:  # noqa: N802
        global _latest_trace
        path = self.path.split("?", 1)[0]
        if path == _HEALTH_PATH:
            if self._forbid_untrusted():
                return
            nonce = parse_qs(urlparse(self.path).query).get("nonce", [""])[0][:128]
            self._send_json(200, {"ok": True, "service": "algoverse-viewer",
                                  "proof": _proof(_session_token, nonce)})
            return
        if path == _TRACE_PATH:
            if self._forbid_untrusted(require_token=True):
                return
            with _latest_lock:
                doc = _latest_trace
            if doc is None:
                # A restarted viewer still serves the last trace pushed by any instance.
                doc = _read_trace_cache()
            if doc is None:
                self._send_json(404, {"ok": False, "error": "no trace loaded"})
                return
            self._send_json(200, doc)
            return
        if path in ("/", "/index.html", "/player", "/trace"):
            # Always serve the embedded player shell.
            self.path = "/index.html"
        return SimpleHTTPRequestHandler.do_GET(self)

    def do_POST(self) -> None:  # noqa: N802
        global _latest_trace
        path = self.path.split("?", 1)[0]
        if path != _LOAD_PATH:
            self._refuse(404, "not found")
            return
        if self._forbid_untrusted():
            return
        origin = self.headers.get("Origin")
        if origin and origin != f"http://{self.headers.get('Host', '')}":  # another local page
            self._refuse(403, "origin not allowed")
            return
        if self._forbid_untrusted(require_token=True):
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self._refuse(400, "invalid Content-Length")
            return
        if length < 0:
            self._refuse(400, "invalid Content-Length")
            return
        if length > MAX_BODY_BYTES:
            self._refuse(413, f"trace body exceeds {MAX_BODY_BYTES} bytes")
            return
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"ok": False, "error": "invalid JSON"})
            return
        trace = body.get("trace") if isinstance(body, dict) else None
        rejected = validate_trace_payload(trace, body_bytes=len(raw))
        if rejected:
            code, message = rejected
            self._send_json(code, {"ok": False, "error": message})
            return
        assert isinstance(trace, dict)
        with _latest_lock:
            _latest_trace = trace
        _write_trace_cache(trace)
        self._send_json(200, {"ok": True, "url": "/", "algorithm": trace.get("algorithm")})


class ViewerServer(ThreadingHTTPServer):
    """HTTP server for the viewer.

    Windows SO_REUSEADDR lets a second process bind a port that is already
    listening, which silently splits pushes from browser polls across two
    instances, so the option stays off there.
    """

    allow_reuse_address = sys.platform != "win32"
    daemon_threads = True

    def server_bind(self) -> None:
        bind_loopback(self)


def serve_forever(*, host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> None:
    if host not in ("127.0.0.1", "localhost", "::1"):
        raise ValueError("the viewer serves this machine only; give it a loopback address")
    dist = viewer_dist_dir()
    if not dist.is_dir():
        raise RuntimeError(f"Viewer dist missing: {dist}")

    httpd = ViewerServer((host, port), _ViewerHandler)
    # Written once the port is ours, readable by this user only.
    write_private_file(_secret_file(httpd.server_address[1]), _session_token.encode("ascii", "replace"))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
