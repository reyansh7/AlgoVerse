"""Combine the shard result files of benchmarks/unseen/run.py and check all 150 programs.

    python benchmarks/unseen/aggregate.py shard-*.json [--expect py=62 cpp=44 java=44]

Prints a per-language count and every failing program by name. Exits 1 on any failure
or when a language has fewer programs than expected (a lost shard must not look green).
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--expect", nargs="*", default=[], metavar="LANG=N")
    args = ap.parse_args()
    expect = {k: int(v) for k, v in (e.split("=") for e in args.expect)}
    rows = [r for f in args.files for r in json.loads(f.read_text(encoding="utf-8"))]
    bad = False
    for lang in sorted({r["lang"] for r in rows} | set(expect)):
        mine = [r for r in rows if r["lang"] == lang]
        names = [r["name"] for r in mine]
        failed = [r for r in mine if r["fail"]]
        want = expect.get(lang)
        print(f"{lang}: {len(mine) - len(failed)}/{len(mine)} pass" + (f" (expected {want} programs)" if want is not None else ""))
        for r in failed:
            print(f"  FAIL {r['name']}: {'; '.join(r['fail'])[:260]}")
        if len(set(names)) != len(names):
            print(f"  DUPLICATE programs in {lang}")
            bad = True
        if want is not None and len(mine) != want:
            print(f"  MISSING: {lang} has {len(mine)} of {want} programs")
            bad = True
        bad = bad or bool(failed)
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
