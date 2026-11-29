"""Run the legacy SafetyTests timeout test 20 times (M1 known hang, fixed in M3).

    <python> benchmarks/m2/timeout_repro.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "python", "tests"))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "python"))
from test_emit_and_safety import SafetyTests  # noqa: E402

ok = 0
with open(os.devnull, "w") as null:
    for _ in range(20):
        r = unittest.TextTestRunner(verbosity=0, stream=null).run(SafetyTests("test_timeout_aborts_and_records_an_error"))
        ok += r.wasSuccessful()
print(f"{ok}/20 passed on {sys.version.split()[0]}")
sys.exit(0 if ok == 20 else 1)
