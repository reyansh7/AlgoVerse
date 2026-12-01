# Algoverse Python SDK

Trace a running Python program into language-independent IR v1 and inspect
it in Studio. This package is a *producer* (ADR-0015). Structure and
animation are inferred from evidence, not from the function name.

Requires Python ≥ 3.11 to run the current tracer backends (the metadata
still allows ≥ 3.9 for packaging; 3.11–3.14 are tested). Zero runtime
dependencies. Node is not required to *install or run* a built wheel.

## Install

From a wheel (no Node, no checkout):

```bash
pip install algoverse-0.2.0-py3-none-any.whl
```

From this repository, after `cd studio && npm run build` so
`algoverse/_studio` exists:

```bash
pip install -e sdk/python
```

## Quick start

```python
from algoverse import trace

@trace
def bubble_sort(arr):
    n = len(arr)
    for i in range(n - 1):
        for j in range(n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr

bubble_sort([5, 4, 3, 2])
```

Or from the shell:

```bash
algoverse run script.py --save out.avtrace
algoverse inspect out.avtrace
algoverse open out.avtrace
algoverse doctor
```

`@visualize` still exists for one minor release: it maps onto `@trace`,
emits `DeprecationWarning`, and uses the transparent tracer.

Headless: `ALGOVERSE_OPEN=0` or `@trace(open=False)`. Quiet stderr:
`ALGOVERSE_QUIET=1`.

## CLI

See `docs/architecture/m7.md` and `docs/architecture/api.md` §8.
