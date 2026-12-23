"""``python -m algoverse`` entry point."""

from __future__ import annotations

import os
import sys

if __name__ == "__main__":
    # ``-m`` put the current folder first on the path. The recorder's imports must not come from
    # there, and ``python script.py`` would not give it to the script.
    if not sys.flags.safe_path and sys.path and sys.path[0] in ("", os.getcwd()):
        del sys.path[0]
    from .cli import main

    raise SystemExit(main())
