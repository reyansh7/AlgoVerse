"""SDK side of the hub: find or start the per-user hub, post events, open the Studio.

Process model (ADR-0004): the hub binds 127.0.0.1, authenticates with a per-hub
token, and exits after an idle timeout (default 10 min). It is reused across
programs via ``<data_dir>/hub.json``.

The hub MUST outlive the traced program: Studio is a browser that often lands
after the algorithm (and the Python process) have already exited. On Windows
that means breaking away from the parent job object; otherwise the job kills
the hub when the script ends and Studio sits on an empty "Waiting for a trace"
page. Idle timeout still reaps the process. Not a sandbox, not a network service.
"""

from __future__ import annotations

import hmac
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
import threading
from dataclasses import dataclass, field
from pathlib import Path

from .hub import HUB_PROTOCOL, token_proof
from .paths import data_dir

TOKEN_HEADER = "X-Algoverse-Token"


@dataclass
class HubInfo:
    port: int
    token: str
    pid: int
    spawned: bool = False
    # the handle of a hub this process started; an owned child
    _proc: subprocess.Popen[bytes] | None = field(default=None, init=False, repr=False, compare=False)

    def studio_url(self, session_id: str) -> str:
        # Token travels in the fragment: never sent in requests, never logged.
        return f"http://127.0.0.1:{self.port}/#session={session_id}&token={self.token}"


def _request(info: HubInfo, method: str, path: str, body: bytes | None = None, timeout: float = 5.0,
             ctype: str = "application/x-ndjson", authorised: bool = True):
    conn = http.client.HTTPConnection("127.0.0.1", info.port, timeout=timeout)
    try:
        headers = {"Host": f"127.0.0.1:{info.port}"}
        if authorised:
            headers[TOKEN_HEADER] = info.token
        if body is not None:
            headers["Content-Type"] = ctype
        conn.request(method, path, body=body, headers=headers)
        resp = conn.getresponse()
        return resp.status, resp.read()
    finally:
        conn.close()


def health(info: HubInfo, timeout: float = 1.0) -> bool:
    """Whether the server on that port is our hub. The token is not sent to find out.

    ``hub.json`` outlives a killed hub, and another program may then hold its port.
    """
    try:
        nonce = secrets.token_urlsafe(24)
        status, body = _request(info, "GET", f"/v1/hello?nonce={nonce}", timeout=timeout, authorised=False)
        data = json.loads(body)
        return (status == 200 and data.get("ok") is True and int(data.get("protocol") or 0) >= HUB_PROTOCOL
                and hmac.compare_digest(str(data.get("proof")).encode(), token_proof(info.token, nonce).encode()))
    except (OSError, ValueError, TypeError, AttributeError, http.client.HTTPException):
        return False


def launch_url(url: str) -> str:
    """``url`` as a browser should be given it: a one-time code in place of the token.

    Other users of the machine can read a command line. The code is spent by the
    first page that redeems it and expires after a minute. Anything that is not a
    hub URL is returned unchanged.
    """
    found = re.match(r"http://127\.0\.0\.1:(\d+)/#(?:session=[^&]*&)?token=([A-Za-z0-9_-]+)$", url)
    if not found:
        return url
    info = HubInfo(int(found[1]), found[2], 0)
    status, body = _request(info, "POST", "/v1/launch", body=b"", ctype="text/plain")
    if status != 200:
        raise RuntimeError(f"hub refused a launch code: {status}")
    return url.replace(f"token={info.token}", f"code={json.loads(body)['code']}")


def redeem(port: int, code: str) -> str | None:
    """What the page does with its code. None when the code is spent or unknown."""
    status, body = _request(HubInfo(port, "", 0), "POST", "/v1/redeem", body=code.encode(), ctype="text/plain",
                            authorised=False)
    return json.loads(body)["token"] if status == 200 else None


def _read_state(home: Path) -> HubInfo | None:
    try:
        d = json.loads((home / "hub.json").read_text(encoding="utf-8"))
        return HubInfo(int(d["port"]), str(d["token"]), int(d["pid"]))
    except (OSError, ValueError, KeyError, TypeError):
        return None


# Win32: not exported by subprocess. Child is not a member of the parent's job,
# so KILL_ON_JOB_CLOSE (Cursor/VS Code/Windows Terminal) cannot take the hub down.
CREATE_BREAKAWAY_FROM_JOB = 0x01000000


def spawn_kwargs(*, breakaway: bool = True) -> dict:
    """Popen options for the background hub.

    CREATE_NO_WINDOW is ignored when combined with DETACHED_PROCESS, so a
    console subsystem interpreter still flashes a window. The hub is not an
    interactive program: no console, a new process group, and (when asked)
    breakaway from the caller's job so the IDE does not reap it. Traced
    programs and debuggers do not use this helper.
    """
    kw: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE, "stderr": subprocess.DEVNULL,
                "close_fds": True}
    if sys.platform == "win32":
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        flags |= getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        if breakaway:
            flags |= CREATE_BREAKAWAY_FROM_JOB
        kw["creationflags"] = flags
    else:
        kw["start_new_session"] = True
    return kw


def ensure_hub(home: Path | None = None, idle: float | None = None, timeout: float = 15.0) -> HubInfo:
    home = home or data_dir()
    existing = _read_state(home)
    if existing is not None and health(existing):
        return existing
    if idle is None:
        idle = float(os.environ.get("ALGOVERSE_HUB_IDLE") or 600)
    # The hub always binds 127.0.0.1 (HubServer refuses anything else).
    # -P: nothing in the user's current directory may be imported in place of a module.
    args = [sys.executable, "-P", "-m", "algoverse.runtime.hub", "--idle", str(idle), "--home", str(home),
            "--ready-stdout"]
    env = dict(os.environ)
    pkg_parent = str(Path(__file__).resolve().parent.parent.parent)
    env["PYTHONPATH"] = pkg_parent + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    try:
        proc = subprocess.Popen(args, env=env, **spawn_kwargs(breakaway=True))
    except OSError:
        proc = subprocess.Popen(args, env=env, **spawn_kwargs(breakaway=False))
    line: list[bytes] = []
    stdout = proc.stdout
    assert stdout is not None, "spawn_kwargs pipes the hub's stdout"

    def _read():
        try:
            line.append(stdout.readline())
        except (OSError, ValueError):  # no line is read; the caller reports that the hub did not start
            pass

    reader = threading.Thread(target=_read, daemon=True)
    reader.start()
    reader.join(timeout)
    try:
        stdout.close()
    except OSError:  # nothing more is read from it
        pass
    if not line or not line[0]:
        try:
            proc.kill()
        except OSError:  # it has already exited
            pass
        raise RuntimeError("hub did not become ready")
    d = json.loads(line[0].decode("utf-8"))
    info = HubInfo(int(d["port"]), str(d["token"]), int(d["pid"]), spawned=True)
    info._proc = proc
    return info


def post_lines(info: HubInfo, session_id: str, lines: list[str], *, batch: int = 5000) -> None:
    if not lines:
        return
    for i in range(0, len(lines), batch):
        chunk = lines[i:i + batch]
        body = ("\n".join(chunk) + "\n").encode("utf-8")
        status, data = _request(info, "POST", f"/v1/sessions/{session_id}/events", body, timeout=30)
        if status != 200:
            raise RuntimeError(f"hub rejected events: HTTP {status} {data[:200]!r}")
