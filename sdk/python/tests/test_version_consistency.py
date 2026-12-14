"""One version, everywhere it is written.

The package version lives in pyproject.toml, `algoverse.__version__`, and as a
literal `adapter_version` in the producer header of every adapter (some of them
are embedded Java/JavaScript sources that cannot import the package). A bump that
misses one would put a version in recordings that no installed package has.
"""

from __future__ import annotations

import re
import tomllib
import unittest
from pathlib import Path

import algoverse

PKG = Path(algoverse.__file__).resolve().parent
PYPROJECT = PKG.parent / "pyproject.toml"

# PEP 440: release segment plus an optional pre-release (a/b/rc). Dev, post and
# local segments are deliberately not accepted for anything we publish.
PUBLISHABLE = re.compile(r"^\d+\.\d+\.\d+((a|b|rc)\d+)?$")

ADAPTER_VERSION = re.compile(r"""adapter_version["']?\s*[,:]\s*["']([^"']+)["']""")


@unittest.skipUnless(PYPROJECT.is_file(), "source checkout only (pyproject.toml is not in a wheel)")
class VersionConsistency(unittest.TestCase):
    def test_pyproject_matches_module(self):
        declared = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))["project"]["version"]
        self.assertEqual(declared, algoverse.__version__)

    def test_version_is_publishable_pep440(self):
        self.assertRegex(algoverse.__version__, PUBLISHABLE)

    def test_every_adapter_header_uses_the_package_version(self):
        found: dict[str, str] = {}
        for path in sorted((PKG / "adapters").rglob("*")):
            if path.suffix not in {".py", ".java", ".mjs", ".js"}:
                continue
            for m in ADAPTER_VERSION.finditer(path.read_text(encoding="utf-8", errors="replace")):
                found[path.relative_to(PKG).as_posix()] = m.group(1)
        # the literal must exist in the adapters we know embed one, so a rename
        # of the field cannot silently turn this test into a no-op
        for must in ("adapters/gdbmi.py", "adapters/runtime/JavaTrace.java", "adapters/runtime/js_trace.mjs"):
            self.assertIn(must, found)
        wrong = {p: v for p, v in found.items() if v != algoverse.__version__}
        self.assertEqual(wrong, {}, f"adapter_version differs from algoverse.__version__ {algoverse.__version__!r}")


if __name__ == "__main__":
    unittest.main()
