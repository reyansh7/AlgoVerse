"""SDK side of the hub: find or start the per-user hub, post events, open the Studio.

Process model (ADR-0004 section 1): the hub is a *non-detached* child process
(no ``DETACHED_PROCESS``, no ``start_new_session``) that exits by itself after
an idle timeout. It is reused across programs via ``<data_dir>/hub.json``
(owner-only file holding port, token and pid), validated with an authenticated
``/v1/health`` call before reuse.
"""

from __future__ import annotations

import http.client
import json
import os
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from .paths import data_dir

TOKEN_HEADER = "X-Algoverse-Token"


@dataclass
class HubInfo:
    port: int
    token: str
    pid: int
    spawned: bool = False

    def studio_url(self, session_id: str) -> str:
        # Token travels in the fragment: never sent in requests, never logged.
        return f"http://127.0.0.1:{self.port}/#session={session_id}&token={self.token}"


def _request(info: HubInfo, method: str, path: str, body: bytes | None = None, timeout: float = 5.0,
             ctype: str = "application/x-ndjson"):
    conn = http.client.HTTPConnection("127.0.0.1", info.port, timeout=timeout)
    try:
        headers = {"Host": f"127.0.0.1:{info.port}", TOKEN_HEADER: info.token}
        if body is not None:
            headers["Content-Type"] = ctype
        conn.request(method, path, body=body, headers=headers)
        resp = conn.getresponse()
        return resp.status, resp.read()
    finally:
        conn.close()


def health(info: HubInfo, timeout: float = 1.0) -> bool:
    try:
        status, body = _request(info, "GET", "/v1/health", timeout=timeout)
        return status == 200 and json.loads(body).get("ok") is True
    except (OSError, ValueError, http.client.HTTPException):
        return False


def _read_state(home: Path) -> HubInfo | None:
    try:
        d = json.loads((home / "hub.json").read_text(encoding="utf-8"))
        return HubInfo(int(d["port"]), str(d["token"]), int(d["pid"]))
    except (OSError, ValueError, KeyError, TypeError):
        return None


def spawn_kwargs() -> dict:
    """Popen options: owned (not detached, same session), no console window, quiet."""
    kw: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE, "stderr": subprocess.DEVNULL,
                "close_fds": True}
    if sys.platform == "win32":
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return kw


def ensure_hub(home: Path | None = None, idle: float | None = None, timeout: float = 15.0) -> HubInfo:
    home = home or data_dir()
    existing = _read_state(home)
    if existing is not None and health(existing):
        return existing
    if idle is None:
        idle = float(os.environ.get("ALGOVERSE_HUB_IDLE") or 600)
    # The hub always binds 127.0.0.1 (HubServer refuses anything else).
    args = [sys.executable, "-m", "algoverse.runtime.hub", "--idle", str(idle), "--home", str(home),
            "--ready-stdout"]
    env = dict(os.environ)
    pkg_parent = str(Path(__file__).resolve().parent.parent.parent)
    env["PYTHONPATH"] = pkg_parent + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    proc = subprocess.Popen(args, env=env, **spawn_kwargs())
    line: list[bytes] = []

    def _read():
        try:
            line.append(proc.stdout.readline())
        except Exception:  # noqa: BLE001
            pass

    reader = threading.Thread(target=_read, daemon=True)
    reader.start()
    reader.join(timeout)
    try:
        proc.stdout.close()
    except Exception:  # noqa: BLE001
        pass
    if not line or not line[0]:
        try:
            proc.kill()
        except Exception:  # noqa: BLE001
            pass
        raise RuntimeError("hub did not become ready")
    d = json.loads(line[0].decode("utf-8"))
    info = HubInfo(int(d["port"]), str(d["token"]), int(d["pid"]), spawned=True)
    info._proc = proc  # type: ignore[attr-defined]  # keep the handle: owned child
    return info


def post_lines(info: HubInfo, session_id: str, lines: list[str]) -> None:
    body = ("\n".join(lines) + "\n").encode("utf-8")
    status, data = _request(info, "POST", f"/v1/sessions/{session_id}/events", body, timeout=30)
    if status != 200:
        raise RuntimeError(f"hub rejected events: HTTP {status} {data[:200]!r}")
