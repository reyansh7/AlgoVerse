"""The two time limits of a native run, and the signals that end or interrupt the program.

``ALGOVERSE_RUN_TIMEOUT`` (``--timeout``) is the hard limit: the program is stopped.
The recording budget ends earlier, so that a program the debugger slows down can
still finish: recording stops and the program runs on at its own speed.
"""
from __future__ import annotations

import math
import os
import signal
import sys
from dataclasses import dataclass

from ..budget import default_record_budget


class RecordingSpent(BaseException):
    """The recording budget ran out while the debugger was being waited for.

    Not an ``Exception``: the readers' error handling must not take it for a
    value that could not be read.
    """


def _seconds(name: str) -> float | None:
    try:
        value = float(os.environ.get(name) or "")
    except ValueError:
        return None
    return value if math.isfinite(value) and value >= 0 else None


@dataclass(frozen=True)
class Limits:
    timeout: float | None  # seconds after the start at which the program is stopped
    record: float | None  # seconds after the start at which recording stops

    @classmethod
    def from_environment(cls) -> "Limits":
        timeout = _seconds("ALGOVERSE_RUN_TIMEOUT") or None
        record = _seconds("ALGOVERSE_RECORD_BUDGET")
        if record is None and timeout is not None:
            record = default_record_budget(timeout)
        return cls(timeout, record)


def interrupt_process(pid: int) -> bool:
    """Make the debugger stop a program that is running. The program is not told."""
    try:
        if sys.platform != "win32":
            os.kill(pid, signal.SIGINT)  # GDB stops on it and does not pass it on
            return True
        import ctypes
        from ctypes import wintypes

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.DebugBreakProcess.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        process = kernel.OpenProcess(0x001F0FFF, False, pid)  # PROCESS_ALL_ACCESS
        if not process:
            return False
        try:
            return bool(kernel.DebugBreakProcess(process))
        finally:
            kernel.CloseHandle(process)
    except (OSError, ValueError):
        return False


def kill_process(pid: int) -> None:
    try:
        os.kill(pid, getattr(signal, "SIGKILL", signal.SIGTERM))  # Windows: TerminateProcess
    except (OSError, ValueError):
        pass
