"""The program's own stdout and stderr, kept in the recording.

Each adapter copies the bytes the program wrote at the point where it already passes them on, so
what reaches the terminal is unchanged. The copy is stored as ``x-io`` events (the schema's
extension kind) just before ``session.end``: one per stream, holding the whole text.

Rules, the same as for every other value in a recording:

* Nothing is invented. Bytes that are not valid UTF-8 are replaced by U+FFFD and the event says
  ``lossy``.
* A stream longer than ``CAP`` bytes is cut and a ``gap`` (``max_bytes``, scope ``values``) says so,
  so such a recording is not marked complete.
* The text is recorded for the whole run, not tied to a step.
"""
from __future__ import annotations

import threading
from typing import Any, Callable

CAP = 256 * 1024
STREAMS = ("stdout", "stderr")


class OutputCapture:
    """Collects what the program wrote to each stream, up to ``CAP`` bytes."""

    def __init__(self, cap: int = CAP) -> None:
        self.cap = cap
        self._lock = threading.Lock()
        self._parts: dict[str, list[bytes]] = {s: [] for s in STREAMS}
        self._kept: dict[str, int] = {s: 0 for s in STREAMS}
        self._total: dict[str, int] = {s: 0 for s in STREAMS}
        # Set when the program started another process while this capture was installed.
        self.child_process = False

    def feed(self, stream: str, data: bytes | str) -> None:
        if not data:
            return
        raw = data if isinstance(data, bytes) else data.encode("utf-8", "surrogatepass")
        with self._lock:
            self._total[stream] += len(raw)
            room = self.cap - self._kept[stream]
            if room <= 0:
                return
            piece = raw[:room]
            self._parts[stream].append(piece)
            self._kept[stream] += len(piece)

    def text(self, stream: str) -> tuple[str, bool]:
        """The kept text, and whether it needed replacement characters."""
        raw = b"".join(self._parts[stream])
        try:
            return raw.decode("utf-8"), False
        except UnicodeDecodeError as exc:
            # A cut that fell inside one character is not a decoding problem of the program's own.
            if self.truncated(stream) and exc.reason == "unexpected end of data" and exc.end == len(raw):
                return raw[: exc.start].decode("utf-8"), False
            return raw.decode("utf-8", "replace"), True

    def truncated(self, stream: str) -> bool:
        return self._total[stream] > self._kept[stream]

    def total(self, stream: str) -> int:
        return self._total[stream]

    def any(self) -> bool:
        return any(self._total[s] for s in STREAMS)

    def write_to(self, add: Callable[[str, str, dict[str, Any]], Any]) -> None:
        """Append the ``x-io`` events (and a gap if a stream was cut) with ``add(kind, provenance, fields)``."""
        if self.child_process:
            add("gap", "observed", {
                "reason": "unsupported", "scope": "events",
                "detail": "the program started another process; what it writes straight to the terminal "
                          "is not in the recording's output",
            })
        for stream in STREAMS:
            if not self._total[stream]:
                continue
            text, lossy = self.text(stream)
            fields: dict[str, Any] = {"stream": stream, "text": text, "bytes": self._total[stream]}
            if lossy:
                fields["lossy"] = True
            if self.truncated(stream):
                fields["truncated"] = True
            add("x-io", "observed", fields)
            if self.truncated(stream):
                add("gap", "observed", {
                    "reason": "max_bytes", "scope": "values",
                    "detail": f"program {stream} was {self._total[stream]} bytes; only the first {self._kept[stream]} are recorded",
                })


def splice_into_file(path: Any, capture: OutputCapture, *, note: tuple[str, str] | None = None) -> bool:
    """Add the output events to a finished recording written by another process.

    The events go in before ``session.end``, which is renumbered and, if a stream was cut, no longer
    says complete. ``note`` is an optional ``(code, message)`` diagnostic, for a run whose output
    could not be copied. Returns False and leaves the file alone if it is not a plain recording that
    ends with ``session.end``.
    """
    import json
    from pathlib import Path

    p = Path(path)
    if p.suffix == ".gz" or not p.is_file():
        return False
    lines = [ln for ln in p.read_text(encoding="utf-8").split("\n") if ln.strip()]
    if not lines:
        return False
    try:
        end = json.loads(lines[-1])
    except ValueError:
        return False
    if end.get("k") != "session.end":
        return False
    seq = end["seq"]
    added: list[dict[str, Any]] = []

    def add(kind: str, prov: str, fields: dict[str, Any]) -> None:
        nonlocal seq
        added.append({"seq": seq, "k": kind, "t": end["t"], "p": prov, **fields})
        seq += 1

    if note is not None:
        add("diag", "observed", {"level": "info", "code": note[0], "message": note[1]})
    if capture.any():
        capture.write_to(add)
    if not added:
        return True
    end["seq"] = seq
    end["events"] = seq + 1
    if any(e["k"] == "gap" for e in added):
        end["complete"] = False
    body = lines[:-1] + [json.dumps(e, separators=(",", ":")) for e in added] + [json.dumps(end, separators=(",", ":"))]
    p.write_text("\n".join(body) + "\n", encoding="utf-8", newline="\n")
    return True


class Tee:
    """A file object that passes everything on to the real stream and keeps a copy of what is written.

    Every other attribute (``buffer``, ``encoding``, ``isatty``, ``fileno``, ``reconfigure`` ...) is the
    real stream's own, so the program cannot tell the difference.
    """

    def __init__(self, inner: Any, name: str, capture: OutputCapture) -> None:
        object.__setattr__(self, "_inner", inner)
        object.__setattr__(self, "_name", name)
        object.__setattr__(self, "_capture", capture)

    def write(self, data: Any) -> Any:
        n = self._inner.write(data)
        if isinstance(data, (str, bytes)):
            self._capture.feed(self._name, data)
        return n

    def writelines(self, lines: Any) -> None:
        for line in lines:
            self.write(line)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def __setattr__(self, name: str, value: Any) -> None:
        setattr(self._inner, name, value)

    def __iter__(self) -> Any:
        return iter(self._inner)

    def __enter__(self) -> Any:
        return self

    def __exit__(self, *exc: Any) -> None:
        return None


_CHILD_EVENTS = frozenset({
    "subprocess.Popen", "os.system", "os.posix_spawn", "os.spawn", "os.exec", "os.fork", "os.forkpty",
    "os.startfile",
})
_watching: list[OutputCapture] = []
_hooked = False


def _audit(event: str, args: tuple) -> None:
    if event in _CHILD_EVENTS:
        for capture in _watching:
            capture.child_process = True


def install(capture: OutputCapture) -> tuple[Any, Any, Any, Any]:
    """Wrap ``sys.stdout`` and ``sys.stderr``. Returns what ``uninstall`` needs.

    A child process shares the terminal, so its output never passes through the wrapper; the audit
    hook notes that one was started, which ``write_to`` turns into a gap. The hook stays for the life
    of the process (audit hooks cannot be removed) and does nothing while no capture is installed.
    """
    import sys

    global _hooked
    if not _hooked:
        sys.addaudithook(_audit)
        _hooked = True
    _watching.append(capture)
    out, err = sys.stdout, sys.stderr
    tee_out = Tee(out, "stdout", capture) if out is not None else None
    tee_err = Tee(err, "stderr", capture) if err is not None else None
    if tee_out is not None:
        sys.stdout = tee_out
    if tee_err is not None:
        sys.stderr = tee_err
    return out, err, tee_out, tee_err


def uninstall(token: tuple[Any, Any, Any, Any]) -> None:
    """Put the real streams back, unless the program has already replaced them itself."""
    import sys

    out, err, tee_out, tee_err = token
    for capture in [t._capture for t in (tee_out, tee_err) if t is not None][:1]:
        if capture in _watching:
            _watching.remove(capture)
    if tee_out is not None and sys.stdout is tee_out:
        sys.stdout = out
    if tee_err is not None and sys.stderr is tee_err:
        sys.stderr = err
