# Independent held-out set 3 (heldout3)

21 programs downloaded **verbatim** from TheAlgorithms/Python at the same pinned commit
(`30507bbe41397065728167fb09aa820f9fce8dc7`), from upstream files that are in none of the earlier splits
(sorts were avoided on purpose: the earlier splits already over-represent them).

Labels were written from reading the upstream source and the driver, following `LABELING.md`, **before any
recogniser run on these programs**; they landed in commit `c42298f`, and the only edit afterwards was none. (One driver
fix happened *before* that commit: `dijkstra_matrix` had `data: null`.) The recogniser was **not** edited after the
labels landed, and the dev/heldout/heldout2 splits were not retuned on their errors: the M9 recogniser changes
(`or`/`not`/partial-operand compare facts, container-linked trees) were made from the dev split and from the
authored probes in `examples/m9/semantics/`.

Scored once, recogniser SHA256 `5653848C8E65709B67F5EB4F2913243171FF05F35878DE1E2CD78FF18E437875`:

| split (3.13) | ops precision / recall | structures precision / recall |
|---|---|---|
| heldout3 | 0.887 / 0.797 (TP 47, FP 6, FN 12) | 0.947 / 0.923 (TP 36, FP 2, FN 3) |

This does **not** meet the 0.95 / 0.90 target. Known contributing causes (from the report, not tuned):
- `peak_divide`: my chosen input makes the upstream `peak()` raise `IndexError` (three[2] on a 2-element slice);
  the recording is the partial trace up to the exception, and it is still scored.
- Compares whose operands are calls (`sum(path) > max_sum`) or comprehension filters (`e < pivot`) are not branch
  events the tracer can evaluate: false negatives, kept (the labels describe the program, not the tracer).
- A list used as a deque at both ends (`monotonic_window`) is labelled queue + stack operations; the recogniser sees
  it as neither and reports `delete`.
- Slot-reuse false positives on linked-list builders (`partition_linked_list`, `remove_nth_from_end`).
- Python 3.11 was not scored for this split.

Files: `reports/heldout3-py313.{md,json}`. Reproduce:
```
PYTHONPATH=sdk/python python corpus/run_corpus.py corpus/out-heldout3
cd studio && npx tsx ../corpus/evaluate.ts ../corpus/out-heldout3 --split heldout3 --md ../corpus/reports/heldout3-py313.md --json ../corpus/reports/heldout3-py313.json
```
