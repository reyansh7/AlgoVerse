"""Algoverse local hub: loopback HTTP + SSE server for live sessions (ADR-0004, contract C3).

Standard library only. Run as ``python -m algoverse.runtime.hub``; the SDK
starts it as an *owned, non-detached* child (see ``hub_client.ensure_hub``)
and it exits by itself after ``--idle`` seconds without requests.

Routes (v1)
-----------
Static (no token, no data): ``GET /`` and ``GET /index.html``, ``GET /assets/<file>``
(the bundled Studio from ``algoverse/_studio``).

API (header ``X-Algoverse-Token`` required, 128-bit random per hub):

* ``GET  /v1/health``
* ``GET  /v1/sessions``                       list sessions
* ``POST /v1/sessions/{id}/events``           producer appends NDJSON (contiguous ``seq``)
* ``GET  /v1/sessions/{id}/events``           full NDJSON so far
* ``GET  /v1/sessions/{id}/stream``           SSE: ``id: <seq>``; resumes after ``Last-Event-ID``

Every request must carry ``Host: 127.0.0.1:<port>`` or ``localhost:<port>``
(DNS-rebinding defence); any cross-origin ``Origin`` is refused; no CORS
headers are ever sent; there are no execution or file-read endpoints.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import re
import secrets
import signal
import socket
import sys
import socketserver
import threading
import time
from http.server import HTTPServer, BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import IO
from urllib.parse import parse_qs, urlsplit

from .paths import data_dir, ensure_private_dir, write_private_file

STUDIO_DIR = Path(__file__).resolve().parent.parent / "_studio"
TOKEN_HEADER = "X-Algoverse-Token"
# Bump when the hub's on-disk/session contract changes so ensure_hub replaces a
# stale process instead of reusing one that still writes zero-byte recordings.
HUB_PROTOCOL = 3
CODE_SECONDS = 60.0  # how long a browser has to redeem its launch code


def peer_uid(client_port: int, server_port: int, table: Path = Path("/proc/net/tcp")) -> int | None:
    """The user owning a loopback connection to us, where Linux tells. None when it does not."""
    try:
        rows = table.read_text(encoding="ascii").splitlines()[1:]
    except (OSError, ValueError):
        return None
    for row in rows:
        fields = row.split()
        if len(fields) > 7 and fields[1].endswith(f":{client_port:04X}") and fields[2].endswith(f":{server_port:04X}"):
            return int(fields[7])
    return None


def token_proof(token: str, nonce: str) -> str:
    """What only a holder of ``token`` can answer to ``nonce``."""
    return hmac.new(token.encode(), b"algoverse-hub:" + nonce.encode("utf-8", "replace"), hashlib.sha256).hexdigest()
MAX_BODY = 16 * 1024 * 1024
MAX_SESSION_BYTES = 512 * 1024 * 1024
STORE_MAX_BYTES = 256 * 1024 * 1024
STORE_MAX_FILES = 50
MAX_SESSIONS = 64  # held in memory at once
MAX_LIVE_BYTES = MAX_SESSION_BYTES  # and together no more than one of them may be
ABANDONED_SECONDS = 600.0  # an unfinished session nothing has been added to
_SID = re.compile(r"^[0-9a-fA-F-]{8,64}$")
_MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json",
    ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon", ".map": "application/json",
}
_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "connect-src 'self'; worker-src 'self' blob:; font-src 'self'; base-uri 'none'; "
        "frame-ancestors 'none'; form-action 'none'")


def linger(handler: BaseHTTPRequestHandler, limit: int, seconds: float = 5.0) -> None:
    """After answering a request whose body was not read: read what the client is still sending.

    Closing a socket with unread bytes resets it on Windows, and the answer is lost. Bounded in
    bytes and in time."""
    try:
        left = int(handler.headers.get("Content-Length") or (limit if handler.headers.get("Transfer-Encoding") else 0))
    except ValueError:
        left = limit
    left = min(left, limit) if left >= 0 else limit
    if not left:
        return
    try:
        handler.wfile.flush()
        handler.connection.shutdown(socket.SHUT_WR)
        deadline = time.monotonic() + seconds
        while left > 0 and (wait := deadline - time.monotonic()) > 0:
            handler.connection.settimeout(wait)
            chunk = handler.rfile.read1(min(left, 65_536))
            if not chunk:
                return
            left -= len(chunk)
    except (OSError, ValueError):
        pass  # the client went away, or sends too slowly: close


class HubSession:
    def __init__(self, sid: str, store: Path | None, *, hydrate: bool = False) -> None:
        self.id = sid
        self.lines: list[str] = []
        self.bytes = 0
        self.ended = False
        self.entry = ""
        self.created = time.time()
        self.used = time.monotonic()
        self.dropped = False  # no longer the hub's object for this id
        self.too_large = False
        self.cond = threading.Condition()
        self.path = (store / f"{sid}.avtrace") if store is not None else None
        self._fh: IO[bytes] | None = None
        if hydrate:
            self._hydrate()

    def _hydrate(self) -> None:
        """Load an existing recording so Studio can reconnect after a hub restart."""
        path = self.path
        if path is None:
            return
        try:
            with path.open("rb") as fh:
                raw = fh.read(MAX_SESSION_BYTES + 1)
        except OSError:
            return
        if not raw:
            return
        if len(raw) > MAX_SESSION_BYTES:
            self.too_large = True
            return
        text = raw.decode("utf-8", errors="replace")
        # Split where lines were joined. U+2028 and friends are text inside a JSON string.
        lines = [ln.replace("\r", " ").rstrip() for ln in text.split("\n") if ln.strip()]
        self.lines = lines
        self.bytes = len(raw)
        for ln in lines:
            try:
                ev = json.loads(ln)
            except (ValueError, TypeError):
                continue
            if not isinstance(ev, dict):
                continue
            k = ev.get("k")
            if k == "session":
                self.entry = str(ev.get("entry") or "")[:200]
            elif k == "session.end":
                self.ended = True

    def _ensure_fh(self) -> None:
        if self._fh is not None or self.path is None:
            return
        flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, "O_BINARY", 0)
        self._fh = os.fdopen(os.open(self.path, flags, 0o600), "ab", buffering=0)

    def append(self, lines: list[str]) -> None:
        with self.cond:
            self._ensure_fh()
            if self._fh is not None:
                self._fh.write(("\n".join(lines) + "\n").encode("utf-8"))
                self._fh.flush()
                try:
                    os.fsync(self._fh.fileno())
                except OSError:
                    pass
            self.lines.extend(lines)
            self.cond.notify_all()

    def close(self) -> None:
        if self._fh is not None:
            try:
                self._fh.close()
            except OSError:
                pass
            self._fh = None


def bind_loopback(server: HTTPServer) -> None:
    """Bind a local server without ``HTTPServer``'s host-name lookup, which can take tens of seconds on macOS."""
    if sys.platform == "win32":  # else another program may bind the same port and share its clients
        server.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    socketserver.TCPServer.server_bind(server)
    server.server_name, server.server_port = str(server.server_address[0]), server.server_address[1]


class HubServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, addr=("127.0.0.1", 0), *, token: str | None = None, idle_timeout: float = 600.0,
                 home: Path | None = None, studio_dir: Path | None = None, persist: bool = True) -> None:
        if addr[0] not in ("127.0.0.1", "::1", "localhost"):
            raise ValueError("the hub binds loopback only")
        super().__init__(addr, HubHandler)
        self.token = token or secrets.token_urlsafe(16)  # 16 bytes = 128 bits
        self.idle_timeout = float(idle_timeout)
        self.last_activity = time.monotonic()
        self.sessions: dict[str, HubSession] = {}
        self.lock = threading.Lock()
        self.codes: dict[str, float] = {}  # launch code -> when it expires
        self.stopping = threading.Event()
        self.home = home
        self.store = ensure_private_dir(home / "sessions") if (home is not None and persist) else None
        self.studio_dir = Path(studio_dir) if studio_dir else STUDIO_DIR
        self.grown = 0  # bytes stored since the last eviction
        port = self.server_address[1]
        self.allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        self.allowed_origins = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}
        if self.store is not None:
            self._evict()

    def server_bind(self) -> None:
        bind_loopback(self)

    @property
    def port(self) -> int:
        return self.server_address[1]

    def touch(self) -> None:
        self.last_activity = time.monotonic()

    def session(self, sid: str, create: bool = False) -> HubSession | None:
        """The session ``sid``, loading a stored one. None when there is none, or no room for it."""
        if not _SID.fullmatch(sid):  # the id becomes a file name
            return None
        with self.lock:
            s = self.sessions.get(sid)
        if s is not None:
            return s
        loaded = HubSession(sid, self.store, hydrate=True)
        if loaded.too_large or not (loaded.lines or create):
            return None
        with self.lock:
            existing = self.sessions.get(sid)
            if existing is not None:
                return existing
            if not self._make_room(None, loaded.bytes):
                return None
            self.sessions[sid] = loaded
        if create and self.store is not None:
            self._evict()
        return loaded

    def room_for(self, sess: HubSession, extra: int) -> bool:
        with self.lock:
            return self._make_room(sess, extra)

    def _make_room(self, keep: HubSession | None, extra: int) -> bool:
        """With ``self.lock`` held: drop finished or abandoned sessions from memory (their files
        stay) until ``extra`` bytes fit, and one more session unless ``keep`` is already held."""
        def fits() -> bool:
            return (len(self.sessions) + (keep is None) <= MAX_SESSIONS
                    and sum(s.bytes for s in self.sessions.values()) + extra <= MAX_LIVE_BYTES)

        if fits():
            return True
        if self.store is None:  # dropping would lose the only copy
            return False
        idle = time.monotonic() - ABANDONED_SECONDS
        for s in sorted(self.sessions.values(), key=lambda s: (not s.ended, s.used)):
            if s is keep or not (s.ended or s.used < idle) or not s.cond.acquire(blocking=False):
                continue
            try:
                s.dropped = True
                s.close()
                del self.sessions[s.id]
                s.cond.notify_all()
            finally:
                s.cond.release()
            if fits():
                return True
        return False

    def _evict(self) -> None:
        if self.store is None:  # nothing is kept on disk
            return
        with self.lock:
            held = set(self.sessions)
            self.grown = 0
        try:
            files = sorted((p.stat().st_mtime, p.stat().st_size, p) for p in self.store.glob("*.avtrace"))
        except OSError:
            return
        total, count = sum(size for _, size, _ in files), len(files)
        for _, size, p in files:
            if total <= STORE_MAX_BYTES and count <= STORE_MAX_FILES:
                break
            if p.stem in held:
                continue
            try:
                p.unlink(missing_ok=True)
            except OSError:
                continue
            total, count = total - size, count - 1

    def idle_watch(self) -> None:
        while not self.stopping.wait(0.25):
            if time.monotonic() - self.last_activity > self.idle_timeout:
                self.stop()
                return

    def stop(self) -> None:
        if self.stopping.is_set():
            return
        self.stopping.set()
        for s in list(self.sessions.values()):
            with s.cond:
                s.cond.notify_all()
            s.close()
        threading.Thread(target=self.shutdown, daemon=True).start()


class HubHandler(BaseHTTPRequestHandler):
    server: HubServer
    protocol_version = "HTTP/1.0"
    server_version = "algoverse-hub"
    sys_version = ""

    def log_message(self, fmt, *args):  # never log (URLs/headers could carry data)
        return

    # ---------------------------------------------------------------- helpers
    def _send(self, status: int, body: bytes = b"", ctype: str | None = "text/plain; charset=utf-8",
              extra: dict | None = None) -> None:
        unread = self.command == "POST" and not getattr(self, "_body_read", False)
        self.send_response(status)
        if ctype:
            self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)
        if unread:
            linger(self, 2 * MAX_BODY)

    def _json(self, status: int, obj) -> None:
        self._send(status, json.dumps(obj).encode("utf-8"), "application/json")

    def _guard(self, api: bool) -> bool:
        host = (self.headers.get("Host") or "").strip().lower()
        if host not in self.server.allowed_hosts:
            self._send(421, b"misdirected request")
            return False
        origin = self.headers.get("Origin")
        if origin is not None and origin not in self.server.allowed_origins:
            self._send(403, b"cross-origin request refused")
            return False
        if api:
            if (self.headers.get("Sec-Fetch-Site") or "").lower() == "cross-site":
                self._send(403, b"cross-site request refused")
                return False
            tok = self.headers.get(TOKEN_HEADER) or ""
            if not hmac.compare_digest(tok.encode(), self.server.token.encode()):
                self._send(401, b"token required")
                return False
        return True

    # ---------------------------------------------------------------- verbs
    def do_OPTIONS(self):  # no CORS, ever
        self.server.touch()
        if not self._guard(api=False):
            return
        self._send(405, b"method not allowed", extra={"Allow": "GET, POST"})

    def do_HEAD(self):
        self.do_GET()

    def _redeem(self) -> None:
        """A launch code for the token, once. The browser has no token to show yet."""
        if not self._guard(api=False) or (self.headers.get("Sec-Fetch-Site") or "").lower() == "cross-site":
            return None
        try:
            n = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            n = -1
        if not 0 < n <= 256:
            return self._send(400, b"bad length")
        code = self.rfile.read(n).decode("ascii", "replace")
        self._body_read = True
        # Another user can read the code on the browser's command line and race the
        # page for it. Root and unknown owners (a WSL or container relay) pass.
        owner = peer_uid(self.client_address[1], self.server.server_address[1])
        if owner not in (None, 0) and hasattr(os, "getuid") and owner != os.getuid():
            return self._send(403, b"another user's connection")
        with self.server.lock:
            expires = self.server.codes.pop(code, 0.0)
        if expires < time.monotonic():
            return self._send(401, b"unknown or used code")
        return self._json(200, {"token": self.server.token})

    def do_GET(self):
        self.server.touch()
        path = urlsplit(self.path).path
        if path == "/v1/hello":
            # Before a client sends the token: proof that this server holds it.
            if not self._guard(api=False):
                return
            nonce = urlsplit(self.path).query.removeprefix("nonce=")[:128]
            return self._json(200, {"ok": True, "protocol": HUB_PROTOCOL,
                                    "proof": token_proof(self.server.token, nonce)})
        if path.startswith("/v1/"):
            if not self._guard(api=True):
                return
            return self._api_get(path)
        if not self._guard(api=False):
            return
        self._static(path)

    def do_POST(self):
        self.server.touch()
        path = urlsplit(self.path).path
        if path == "/v1/redeem":
            return self._redeem()
        if not path.startswith("/v1/"):
            if self._guard(api=False):
                self._send(404, b"not found")
            return
        if not self._guard(api=True):
            return
        if path == "/v1/launch":
            code = secrets.token_urlsafe(24)
            now = time.monotonic()
            with self.server.lock:
                self.server.codes = {c: t for c, t in self.server.codes.items() if t > now}
                self.server.codes[code] = now + CODE_SECONDS
            return self._json(200, {"code": code})
        m = re.fullmatch(r"/v1/sessions/([^/]+)/events", path)
        if not m or not _SID.match(m.group(1)):
            return self._send(404, b"not found")
        try:
            n = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            return self._send(400, b"bad length")
        if n < 0 or n > MAX_BODY:
            return self._send(413, b"too large")
        body = self.rfile.read(n)
        self._body_read = True
        try:
            text = body.decode("utf-8")
        except UnicodeDecodeError:
            return self._send(400, b"body must be UTF-8 NDJSON")
        while True:
            sess = self.server.session(m.group(1), create=True)
            if sess is None:
                if HubSession(m.group(1), self.server.store, hydrate=True).too_large:
                    return self._send(413, b"session too large")
                return self._send(429, b"too many running sessions")
            if not self.server.room_for(sess, len(body)):
                return self._send(413, b"the hub holds as much as it may")
            with sess.cond:  # one batch at a time: the sequence and the cap are checked and used together
                if sess.dropped:
                    continue
                status, reply = self._accept(sess, text)
            break
        if self.server.store is not None and self.server.grown > STORE_MAX_BYTES // 8:
            self.server._evict()
        if isinstance(reply, bytes):
            return self._send(status, reply)
        self._json(status, reply)

    def _accept(self, sess: HubSession, text: str):
        """Check a whole batch, then store it. Nothing changes when any line is refused."""
        expected, entry, ended = len(sess.lines), sess.entry, sess.ended
        accepted: list[str] = []
        for raw in text.split("\n"):
            raw = raw.rstrip("\r")
            if not raw.strip():
                continue
            if "\r" in raw:  # ends a line in the event stream: one event would arrive as two
                return 400, b"invalid NDJSON line"
            try:
                ev = json.loads(raw)
                seq = ev["seq"]
            except (ValueError, KeyError, TypeError, RecursionError):
                return 400, b"invalid NDJSON line"
            if type(seq) is not int:  # ``True`` is an int to isinstance
                return 400, b"invalid seq"
            if seq < expected + len(accepted):
                continue  # duplicate from a retried batch: idempotent
            if seq != expected + len(accepted):
                return 409, {"expected": expected + len(accepted), "got": seq}
            if seq == 0:
                if ev.get("k") != "session" or ev.get("session") != sess.id:
                    return 400, b"first event must be the session header"
                entry = str(ev.get("entry") or "")[:200]
            if ev.get("k") == "session.end":
                ended = True
            accepted.append(raw)
        size = sum(len(line.encode("utf-8")) + 1 for line in accepted)
        if sess.bytes + size > MAX_SESSION_BYTES:
            return 413, b"session too large"
        if accepted:
            sess.entry, sess.ended, sess.used = entry, ended, time.monotonic()
            sess.append(accepted)
            sess.bytes += size
            self.server.grown += size
        return 200, {"next": expected + len(accepted)}

    # ---------------------------------------------------------------- API
    def _api_get(self, path: str):
        srv = self.server
        if path == "/v1/health":
            return self._json(200, {"ok": True, "pid": os.getpid(), "api": 1, "protocol": HUB_PROTOCOL})
        if path == "/v1/sessions":
            with srv.lock:
                out = [{"id": s.id, "entry": s.entry, "events": len(s.lines), "ended": s.ended,
                        "created": s.created} for s in srv.sessions.values()]
            return self._json(200, {"sessions": out})
        m = re.fullmatch(r"/v1/sessions/([^/]+)/(events|stream)", path)
        if not m:
            return self._send(404, b"not found")
        sess = srv.session(m.group(1))
        if sess is None:
            return self._send(404, b"unknown session")
        if m.group(2) == "events":
            with sess.cond:
                lines = list(sess.lines)
            return self._send(200, ("\n".join(lines) + ("\n" if lines else "")).encode("utf-8"),
                              "application/x-ndjson")
        return self._sse(sess)

    def _sse(self, sess: HubSession):
        start = 0
        last = self.headers.get("Last-Event-ID")
        if last is None:
            q = parse_qs(urlsplit(self.path).query).get("after")
            last = q[0] if q else None
        if last is not None:
            try:
                start = int(last) + 1
            except ValueError:
                return self._send(400, b"bad Last-Event-ID")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        idx = start
        srv = self.server
        try:
            self.wfile.write(b"retry: 1000\n\n")
            self.wfile.flush()
            while not srv.stopping.is_set():
                if sess.dropped and idx >= len(sess.lines) and not sess.ended:
                    return  # the browser reconnects and finds the current object
                with sess.cond:
                    if idx >= len(sess.lines) and not sess.ended:
                        sess.cond.wait(timeout=10)
                    batch = sess.lines[idx: idx + 2000]
                    ended = sess.ended
                    total = len(sess.lines)
                if batch:
                    out = []
                    for i, line in enumerate(batch):
                        out.append(f"id: {idx + i}\ndata: {line}\n\n")
                    self.wfile.write("".join(out).encode("utf-8"))
                    self.wfile.flush()
                    idx += len(batch)
                    continue
                if ended and idx >= total:
                    self.wfile.write(b"event: end\ndata: {}\n\n")
                    self.wfile.flush()
                    # The trace is finished, but Studio may still be open.
                    # Stay connected so an idle timeout does not drop the session.
                    while not srv.stopping.is_set():
                        srv.touch()
                        with sess.cond:
                            sess.cond.wait(timeout=10)
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
                    return
                srv.touch()
                self.wfile.write(b": keepalive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            return

    # ---------------------------------------------------------------- static
    def _static(self, path: str):
        root = self.server.studio_dir
        if path in ("/", "/index.html"):
            rel = "index.html"
        elif path.startswith("/assets/") and re.fullmatch(r"/assets/[A-Za-z0-9._-]+", path) and ".." not in path:
            rel = path[1:]
        elif path == "/favicon.svg":
            rel = "favicon.svg"
        else:
            return self._send(404, b"not found")
        try:
            target = (root / rel).resolve()
            root_r = root.resolve()
        except OSError:
            return self._send(404, b"not found")
        if root_r not in target.parents or not target.is_file():
            if rel == "index.html":
                msg = ("<!doctype html><meta charset=utf-8><title>Algoverse</title>"
                       "<p>The Algoverse Studio is not built. Run <code>npm run build</code> in "
                       "<code>studio/</code> (see studio/README.md).</p>").encode("utf-8")
                return self._send(200, msg, "text/html; charset=utf-8", {"Content-Security-Policy": _CSP})
            return self._send(404, b"not found")
        ctype = _MIME.get(target.suffix.lower(), "application/octet-stream")
        extra = {"Content-Security-Policy": _CSP} if target.suffix == ".html" else {}
        # The shell names a hashed bundle. Caching index.html keeps a session on the previous Studio.
        if target.suffix == ".html" or rel.startswith("assets/"):
            extra["Cache-Control"] = "no-store"
        self._send(200, target.read_bytes(), ctype, extra)


def serve(port: int = 0, idle: float = 600.0, home: Path | None = None, ready_out=None,
          state_file: bool = True) -> HubServer:
    home = home or data_dir()
    srv = HubServer(("127.0.0.1", port), idle_timeout=idle, home=home)
    if state_file:
        info = {"port": srv.port, "token": srv.token, "pid": os.getpid(), "api": 1,
                "protocol": HUB_PROTOCOL, "started": time.time()}
        write_private_file(home / "hub.json", json.dumps(info).encode("utf-8"))
    if ready_out is not None:
        ready_out.write(json.dumps({"port": srv.port, "token": srv.token, "pid": os.getpid()}) + "\n")
        ready_out.flush()
    return srv


def _survive_parent_exit() -> None:
    """The hub must outlive the traced program (ADR-0004).

    On POSIX, a closed pipe or a hangup when the parent exits kills a process
    that has not ignored SIGPIPE/SIGHUP, and the exit handler then deletes
    hub.json. Windows keeps the hub via process-creation flags in the client.
    """
    if sys.platform == "win32":
        return
    for name in ("SIGHUP", "SIGPIPE"):
        sig = getattr(signal, name, None)
        if sig is None:
            continue
        try:
            signal.signal(sig, signal.SIG_IGN)
        except (OSError, ValueError):
            pass


def main(argv: list[str] | None = None) -> int:
    _survive_parent_exit()
    ap = argparse.ArgumentParser(prog="python -m algoverse.runtime.hub")
    ap.add_argument("--port", type=int, default=int(os.environ.get("ALGOVERSE_PORT") or 0))
    ap.add_argument("--idle", type=float, default=float(os.environ.get("ALGOVERSE_HUB_IDLE") or 600))
    ap.add_argument("--home", default=None)
    ap.add_argument("--ready-stdout", action="store_true", help="print one JSON ready line, then detach stdout")
    ns = ap.parse_args(argv)
    home = Path(ns.home) if ns.home else data_dir()
    ensure_private_dir(home)
    srv = serve(ns.port, ns.idle, home, ready_out=sys.stdout if ns.ready_stdout else None)
    if ns.ready_stdout:
        try:
            devnull = os.open(os.devnull, os.O_WRONLY)
            os.dup2(devnull, 1)
            sys.stdout = open(os.devnull, "w")
        except OSError:
            pass
    watcher = threading.Thread(target=srv.idle_watch, daemon=True)
    watcher.start()
    try:
        srv.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        srv.stopping.set()
        srv.server_close()
        try:
            hub_json = home / "hub.json"
            if hub_json.exists() and json.loads(hub_json.read_text()).get("pid") == os.getpid():
                hub_json.unlink()
        except (OSError, ValueError):
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
