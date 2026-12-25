"""``python -m algoverse`` entry point."""

from __future__ import annotations

import os
import sys

# ``-m`` put the current folder first on the path. The recorder's imports must not come from
# there, and ``python script.py`` would not give it to the script.
if __name__ == "__main__" and not sys.flags.safe_path and sys.path and sys.path[0] in ("", os.getcwd()):
    del sys.path[0]

from .cli import main  # noqa: E402 - after the path is fixed; the ``algoverse`` command imports it from here

if __name__ == "__main__":
    raise SystemExit(main())
