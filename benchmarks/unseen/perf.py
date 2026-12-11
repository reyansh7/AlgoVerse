"""Cold and warm wall time of ``algoverse run`` next to the untraced program, one at a time.

    python benchmarks/unseen/perf.py

Cold means an empty compile cache; warm is the median of the following runs.
"""
from __future__ import annotations

import json
import os
import statistics
import sys
import tempfile
from pathlib import Path

import run as bench

CASES = [("py", "quick_sort"), ("py", "dijkstra"), ("cpp", "quick_sort"), ("cpp", "dijkstra"),
         ("java", "quick_sort"), ("java", "dijkstra")]
WARM_RUNS = 3


def main() -> None:
    rows = []
    for lang, name in CASES:
        source, stdin = next((s, i) for n, s, i in bench.programs(lang) if n == name)
        with tempfile.TemporaryDirectory(prefix="av-perf-", ignore_cleanup_errors=True) as tmp:
            work = Path(tmp)
            file = bench.FILES[lang][1]
            (work / file).write_text(source, encoding="utf-8", newline="\n")
            env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(bench.SDK),
                   "ALGOVERSE_CACHE": str(work / "cache")}
            native = bench.native(lang, work, file, stdin)[3]
            command = [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", file]
            times = [bench.run(command, work, stdin, 240, env)[3] for _ in range(1 + WARM_RUNS)]
            trace = work / "t.avtrace"
            rows.append({"lang": lang, "program": name, "native_s": round(native, 3), "cold_s": round(times[0], 2),
                         "warm_s": round(statistics.median(times[1:]), 2),
                         "events": len(trace.read_text(encoding="utf-8").splitlines()), "trace_kb": trace.stat().st_size // 1024})
            print(rows[-1], flush=True)
    (bench.HERE / "perf.json").write_text(json.dumps(rows, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
