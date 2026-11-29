// Produce REAL IR v1 traces for the TS tests by running the M2 examples through
// the actual Python tracer (no simulated traces). Output: studio/.fixtures/ (git-ignored).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const out = resolve(here, "..", ".fixtures");
mkdirSync(out, { recursive: true });

function python() {
  if (process.env.ALGOVERSE_PYTHON) return process.env.ALGOVERSE_PYTHON;
  const win = join(root, ".venv", "Scripts", "python.exe");
  const nix = join(root, ".venv", "bin", "python");
  if (existsSync(win)) return win;
  if (existsSync(nix)) return nix;
  return process.platform === "win32" ? "python" : "python3";
}

const script = `
import importlib.util, os, sys
from pathlib import Path
os.environ["ALGOVERSE_OPEN"] = "0"
root, out = Path(sys.argv[1]), Path(sys.argv[2])
def load(name):
    spec = importlib.util.spec_from_file_location("m2_" + name, root / "examples" / "m2" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); return mod
from algoverse import trace
b = load("bubble_sort")
b.bubble_sort([64, 34, 25, 12, 22, 11, 90, 47, 5, 73]); trace.last.save(out / "bubble10.avtrace")
b.bubble_sort(list(range(40, 0, -1))); trace.last.save(out / "bubble40-reversed.avtrace")
# recording limit: degrade (line detail dropped) at 3/4, then stop; program unaffected
lim = trace(open=False, max_events=2500)(b.bubble_sort.__wrapped__)(list(range(40, 0, -1)))
assert lim == list(range(1, 41)), lim
trace.last.save(out / "bubble40-limited.avtrace")
g = load("bfs_grid")
graph = g.grid_graph(g.WIDTH, g.HEIGHT, g.WALLS)
g.shortest_path(graph, 0, g.WIDTH * g.HEIGHT - 1); trace.last.save(out / "bfs-grid.avtrace")
for name, call, f in (("failing_index", lambda m: m.pairwise_gaps([3, 8, 9, 15, 22]), "fail-index.avtrace"),
                      ("failing_zero", lambda m: m.bucket_means([4, 9, 14, 6, 11, 21], 5), "fail-zero.avtrace")):
    m = load(name)
    try:
        call(m)
    except (IndexError, ZeroDivisionError):
        pass
    trace.last.save(out / f)
load("run_length").squeeze("aaabccddddbbbaae"); trace.last.save(out / "generic-squeeze.avtrace")
spec = importlib.util.spec_from_file_location("m3_lru", root / "examples" / "m3" / "lru_cache.py")
lru = importlib.util.module_from_spec(spec); spec.loader.exec_module(lru)
c = lru.serve(["a", "b", "a", "c", "d", "b", "e", "a"]); assert (c.hits, c.misses) == (1, 7), (c.hits, c.misses)
trace.last.save(out / "objects-lru.avtrace")
# Universality probes: the same BFS with every identifier renamed and no hint
# in any name, and a variant whose frontier is a plain list used as a queue.
spec = importlib.util.spec_from_file_location("probe_renamed", Path(sys.argv[3]))
pm = importlib.util.module_from_spec(spec); spec.loader.exec_module(pm)
res = pm.zq(graph, 0, 29); assert res == [0, 1, 2, 3, 4, 5, 11, 17, 23, 29], res
trace.last.save(out / "bfs-renamed.avtrace")
pm.qq({1: [2, 3], 2: [4], 3: [4, 5], 4: [6], 5: [6], 6: []}, 1); trace.last.save(out / "bfs-listqueue.avtrace")
# M4 recognition fixtures: heap + linked list + LIFO list in one run, the same
# program with every identifier renamed (no names, no docstrings), and a
# structure-free program for the generic fallback.
def load_path(modname, path):
    spec = importlib.util.spec_from_file_location(modname, path)
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); return mod
tour_src = root / "examples" / "m4" / "structures_tour.py"
t = load_path("m4_tour", tour_src)
want = t.tour([9, 4, 7, 1, 8, 2, 6, 3]); trace.last.save(out / "m4-tour.avtrace")
sys.path.insert(0, str(Path(sys.argv[3]).parent))
from rename_identifiers import rename
renamed_src, names = rename(tour_src.read_text(encoding="utf-8"))
(out / "m4_tour_renamed.py").write_text(renamed_src, encoding="utf-8")
tr = load_path("m4_tour_renamed", out / "m4_tour_renamed.py")
got = getattr(tr, names["tour"])([9, 4, 7, 1, 8, 2, 6, 3]); assert got == want, (got, want)
trace.last.save(out / "m4-tour-renamed.avtrace")
load_path("m4_scalar", root / "examples" / "m4" / "scalar_steps.py").ways(10); trace.last.save(out / "m4-scalar.avtrace")
`;
execFileSync(python(), ["-c", script, root, out, join(here, "probes", "probe_renamed.py")], { stdio: "inherit", env: { ...process.env, ALGOVERSE_OPEN: "0", ALGOVERSE_QUIET: "1" } });
console.log(`fixtures written to ${out}`);
