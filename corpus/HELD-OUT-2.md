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
