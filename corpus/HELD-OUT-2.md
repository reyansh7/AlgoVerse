# Independent held-out set (heldout2)

32 programs downloaded **verbatim** from TheAlgorithms/Python at the same
pinned commit as the original corpus (`30507bbe41397065728167fb09aa820f9fce8dc7`),
from upstream files that were **not** in the original 105-program set.

Labels were written from reading the upstream source and the driver, following
`LABELING.md`, **before any recogniser run** on these programs. The original
`dev` / `heldout` splits were not retuned and `recognize.ts` was not edited
for this set.

Score once:

```
PYTHONPATH=sdk/python python corpus/run_corpus.py corpus/out-heldout2
cd studio && npx tsx ../corpus/evaluate.ts ../corpus/out-heldout2 --split heldout2 --md ../corpus/reports/heldout2-py313.md --json ../corpus/reports/heldout2-py313.json
```

The helper `data_structures/hashing/number_theory/prime_numbers.py` is vendored
only because `hash_table.py` imports it; it is not itself a labelled program.
`sorts/bucket_sort.py` at this commit is not valid Python
(`[*sorted(bucket) for bucket in buckets]`) and was not included.

First-run scores were recorded **after** the labels landed at `ac278dd` and
were not used to change labels or `recognize.ts`. The recogniser already
accepted additive `op:"swap"` from earlier IR work (`ef66973`); that change
was not made for this set. Recogniser SHA256 at score time:
`52b6853e0b16dbd6c3369673c248c000e1817e5b2c6cb2d7dffb6f17c96fd0d4`.

`data_structures/disjoint_set/disjoint_set.py` is vendored verbatim but is
not a labelled program: its `Node` annotation (`parent: Node | None`) is a
`NameError` on CPython 3.11/3.13 without postponed evaluation. The labelled
program is `alternate_disjoint_set` (list-based Union-Find). Drivers for
`finding_bridges` and `articulation_points` pass an edge list and build an
int-keyed adjacency dict in the driver, because a JSON object would stringify
vertex ids. `scc_kosaraju` initializes the module globals the upstream
`__main__` block would have set. `articulation_points.compute_ap` prints and
returns `None`; the driver still calls it so the algorithm is traced.

32 / 32 programs ran, 0 skipped, 0 raised on CPython 3.13.5 and 3.11.18.

First-run micro-averages (identical classification on 3.13 and 3.11):

| split | ops P / R (TP/FP/FN) | structures P / R (TP/FP/FN) |
|---|---|---|
| original heldout (23, earlier first run) | 0.917 / 0.859 (55/5/9) | 1.000 / 0.953 (41/0/2) |
| **heldout2 (32, this first run)** | **0.876 / 0.788 (78/11/21)** | **0.781 / 0.862 (50/14/8)** |

Integrity: 1538 ops on 3.13 and 1544 on 3.11; 0 stamped observed, 0 with a
basis stronger than their evidence, 0 without resolvable evidence.

Full tables: `corpus/reports/heldout2-py313.md` and `heldout2-py311.md`.
Do not retune `recognize.ts` or either held-out label set from these numbers.
