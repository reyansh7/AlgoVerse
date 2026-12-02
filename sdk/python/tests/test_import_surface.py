"""import algoverse must stay cheap: no viewer, rewriter, or story at import."""

from __future__ import annotations

import subprocess
import sys
import unittest


# Modules that historically dominated ``import algoverse`` (http.server / ssl /
# ast / inspect / story profiles). They must load only when a feature needs them.
_FORBIDDEN_ON_IMPORT = (
    "http.server",
    "urllib.request",
    "ssl",
    "algoverse.viewer",
    "algoverse.viewer.service",
    "algoverse.instrument.launch",
    "algoverse.instrument.rewrite",
    "algoverse.instrument.session",
    "algoverse.instrument.visualize",
    "algoverse.story",
    "algoverse.story.profiles",
    "algoverse.story.apply",
    "algoverse.tracing.api",
    "algoverse.tracing.monitoring",
    "algoverse.tracing.settrace",
    "algoverse.cli",
    "algoverse.__main__",
    "algoverse.diagnostics",
)


class ImportSurfaceTests(unittest.TestCase):
    def test_import_algoverse_does_not_load_legacy_stacks(self) -> None:
        code = (
            "import sys, algoverse\n"
            "forbidden = " + repr(_FORBIDDEN_ON_IMPORT) + "\n"
            "loaded = [m for m in forbidden if m in sys.modules]\n"
            "assert loaded == [], loaded\n"
            "assert algoverse.__version__\n"
        )
        proc = subprocess.run(
            [sys.executable, "-c", code],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_from_algoverse_import_trace_does_not_load_viewer(self) -> None:
        code = (
            "import sys\n"
            "from algoverse import trace, __version__\n"
            "assert callable(trace)\n"
            "forbidden = ('algoverse.viewer', 'algoverse.viewer.service', "
            "'http.server', 'algoverse.instrument.rewrite', 'algoverse.story', "
            "'algoverse.ir.writer', 'algoverse.tracing.monitoring', "
            "'inspect', 'webbrowser')\n"
            "loaded = [m for m in forbidden if m in sys.modules]\n"
            "assert loaded == [], loaded\n"
        )
        proc = subprocess.run(
            [sys.executable, "-c", code],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_public_names_are_still_importable(self) -> None:
        from algoverse import (  # noqa: F401
            Trace,
            emit,
            trace,
            visualize,
            apply_story,
        )


if __name__ == "__main__":
    unittest.main()
