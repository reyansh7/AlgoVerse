"""The status of a run that a fault ended, on the GDBs that report it differently."""
from __future__ import annotations

import pytest

from algoverse.adapters import gdbmi

FAST_FAIL = 0xC0000409


@pytest.mark.parametrize("signal_name,fault,exit_code,expected", [
    ("?", FAST_FAIL, 0, FAST_FAIL),          # newer GDB: no status at exit
    ("?", FAST_FAIL, FAST_FAIL, FAST_FAIL),  # older GDB: both say it
    ("?", None, FAST_FAIL, FAST_FAIL),       # no $_siginfo
    ("SIGABRT", None, 3, 3),
    ("SIGSEGV", None, 0, 0xC0000005),
    ("SIGABRT", 0x20474343, 3, 3),           # a C++ throw's code is not a status
])
def test_fault_status(monkeypatch, signal_name, fault, exit_code, expected):
    monkeypatch.setattr(gdbmi.os, "name", "nt")
    assert gdbmi._fatal_status(signal_name, fault, exit_code) & 0xFFFFFFFF == expected


@pytest.mark.parametrize("code,flags,resumed", [
    (0x20474343, 0, True),    # a libgcc throw nothing caught
    (0x21474343, 0, True),    # libgcc's unwind variant of the same code
    (0x20474343, 1, False),   # not continuable
    (FAST_FAIL, 1, False),
    (0xC0000005, 0, False),
    (None, 0, False),
    (0x20474343, None, False),
])
def test_only_what_the_runtime_filter_continues_is_resumed(code, flags, resumed):
    assert gdbmi._runtime_would_resume(code, flags) is resumed
