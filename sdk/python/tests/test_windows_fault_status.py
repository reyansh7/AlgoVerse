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
