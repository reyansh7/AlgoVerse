"""Trace each examples/m9/semantics/*.py main() and save .avtrace (M9 recognition probes; authored for dev, never for scoring)."""
import importlib.util, sys
from pathlib import Path
from algoverse import trace
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
for f in sorted(Path(__file__).parent.glob("*.py")):
    if f.name.startswith("_"): continue
    spec = importlib.util.spec_from_file_location(f"p_{f.stem}", f); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    trace(open=False, live=False)(m.main)()
    trace.last.save(out / f"{f.stem}.avtrace")
    print("saved", f.stem)
