"""E2E driver: run an M2 example through the REAL pipeline (tracer -> hub -> Studio).

The only substitution is the final browser: a recorder registered with the
stdlib ``webbrowser`` module receives the URL that ``@trace`` asks the system to
open (via the normal ``webbrowser.open`` call), and writes it to a file for
Playwright. Everything else (hub spawn, token, POSTs, SSE) is the shipped code.

usage: python driver.py <script.py> <url-file>
"""

import os
import runpy
import sys
import webbrowser


class _Recorder(webbrowser.BaseBrowser):
    def open(self, url, new=0, autoraise=True):  # noqa: D401
        tmp = URL_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(url)
        os.replace(tmp, URL_FILE)
        return True


script, URL_FILE = sys.argv[1], sys.argv[2]
webbrowser.register("algoverse-e2e", None, _Recorder("algoverse-e2e"), preferred=True)
os.environ.setdefault("ALGOVERSE_OPEN", "1")
sys.argv = [script]
runpy.run_path(script, run_name="__main__")
