"""Debugger processes, so that nothing they start outlives the run.

A traced program runs under a debugger this process started. Elsewhere than
Windows a small watcher stops the tree if this process dies. On Windows both
go into a job object that the system empties when this process ends, however it
ends; a process the traced program leaves running is stopped with it.
"""
from __future__ import annotations

import atexit
import os
import signal
import subprocess
import sys
from pathlib import Path
from typing import Any, Iterable

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _KILL_ON_JOB_CLOSE = 0x2000
    _EXTENDED_LIMITS = 9

    class _BasicLimits(ctypes.Structure):
        _fields_ = [
            ("process_time", ctypes.c_int64), ("job_time", ctypes.c_int64), ("flags", wintypes.DWORD),
            ("min_set", ctypes.c_size_t), ("max_set", ctypes.c_size_t), ("active", wintypes.DWORD),
            ("affinity", ctypes.c_size_t), ("priority", wintypes.DWORD), ("scheduling", wintypes.DWORD),
        ]

    class _ExtendedLimits(ctypes.Structure):
        _fields_ = [
            ("basic", _BasicLimits), ("io", ctypes.c_uint64 * 6), ("process_memory", ctypes.c_size_t),
            ("job_memory", ctypes.c_size_t), ("peak_process", ctypes.c_size_t), ("peak_job", ctypes.c_size_t),
        ]

    _kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel.CreateJobObjectW.restype = wintypes.HANDLE
    _kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _kernel.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]

    def _limit(job: int, flags: int) -> bool:
        limits = _ExtendedLimits()
        limits.basic.flags = flags
        return bool(_kernel.SetInformationJobObject(job, _EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)))


def check_batch_arguments(command: list[str]) -> None:
    """Windows runs ``.cmd`` and ``.bat`` through cmd.exe, which re-reads the arguments.

    ``subprocess`` quotes only what has a space, so ``& | < > ^`` in an
    unquoted argument would run as commands; ``%`` and ``"`` do even when quoted.
    """
    if sys.platform != "win32" or not command or not str(command[0]).lower().endswith((".cmd", ".bat")):
        return
    for argument in command[1:]:
        text = str(argument)
        unquoted = not text or (" " not in text and "\t" not in text)
        if "%" in text or '"' in text or unquoted and any(ch in text for ch in "&|<>^"):
            raise OSError(f"{command[0]} runs through cmd.exe, which would not pass on the argument {text!r}")


def spawn(command: list[str], **kwargs: Any) -> subprocess.Popen:
    """``subprocess.Popen`` for a debugger whose children must not be left behind."""
    check_batch_arguments(command)
    proc = subprocess.Popen(command, **kwargs)
    if sys.platform == "win32":
        job = _kernel.CreateJobObjectW(None, None)
        # Failing to contain the tree is not a reason to refuse to run it.
        if job and _limit(job, _KILL_ON_JOB_CLOSE) and _kernel.AssignProcessToJobObject(job, int(proc._handle)):  # type: ignore[attr-defined]  # the Windows handle has no public accessor
            proc.algoverse_job = job  # type: ignore[attr-defined]  # open until this process ends
    else:
        _watch_over(proc)
    return proc


def _watch_over(proc: subprocess.Popen) -> None:
    """Start the watcher for ``proc``. Its stdin closes, unsaid, if this process dies."""
    watcher = subprocess.Popen(
        [sys.executable, "-I", "-S", "-P", __file__, str(proc.pid)],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True,  # Ctrl-C goes to the terminal's group, not to the watcher
    )

    def stand_down() -> None:
        # An exit that leaves the debugger running is not an end of the run.
        if proc.poll() is not None and watcher.stdin is not None:
            try:
                watcher.stdin.write(b"ended")
                watcher.stdin.close()
            except OSError:
                pass

    atexit.register(stand_down)


def kill_tree(proc: subprocess.Popen) -> None:
    """Stop the debugger, the program and everything the program started."""
    job = getattr(proc, "algoverse_job", None)
    if sys.platform == "win32" and job:
        _kernel.TerminateJobObject(job, 1)
    elif sys.platform != "win32":
        _kill(reversed(_descendants(proc.pid)))
    proc.kill()


def _process_table() -> str:
    """``pid ppid`` lines. A slim container has no ``ps``; Linux still has /proc."""
    try:
        return subprocess.run(["ps", "-A", "-o", "pid=,ppid="], check=False, capture_output=True, text=True).stdout
    except OSError:
        pass
    lines = []
    for stat in Path("/proc").glob("[0-9]*/stat"):
        try:
            # The name, in parentheses, may hold spaces: the parent is the second field after it.
            parent = stat.read_text(encoding="utf-8", errors="replace").rpartition(")")[2].split()[1]
        except (OSError, IndexError):
            continue
        lines.append(f"{stat.parent.name} {parent}")
    return "\n".join(lines)


def _kill(pids: Iterable[int]) -> None:
    if sys.platform == "win32":
        return  # POSIX watcher only; Windows ends the tree through its job object
    for pid in pids:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass


def _descendants(root: int) -> list[int]:
    listing = _process_table()
    children: dict[int, list[int]] = {}
    for line in listing.split("\n"):
        fields = line.split()
        if len(fields) == 2:
            children.setdefault(int(fields[1]), []).append(int(fields[0]))
    found: list[int] = []
    queue = [root]
    while queue:
        for child in children.get(queue.pop(), []):
            found.append(child)
            queue.append(child)
    return found


if __name__ == "__main__":  # the watcher
    if not sys.stdin.buffer.read():
        _root = int(sys.argv[1])
        _kill([*reversed(_descendants(_root)), _root])
