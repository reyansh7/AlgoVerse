#!/usr/bin/env python3
"""Build the algoverse wheel+sdist and verify a clean install outside the checkout.

    python scripts/verify_wheel.py --outside /tmp/algoverse-m7-verify

The venv is created outside the source tree. Node and npm are stripped from
PATH. pip install uses --no-index --find-links (offline). The CLI is then
run: doctor, inspect, export, open --no-browser, run --save.
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path


def run(argv, *, env=None, cwd=None, check=True) -> subprocess.CompletedProcess:
    print("+", " ".join(str(a) for a in argv), flush=True)
    return subprocess.run(argv, check=check, env=env, cwd=cwd)


def path_without_node(env: dict) -> dict:
    out = dict(env)
    cleaned = []
    for part in out.get("PATH", "").split(os.pathsep):
        if not part:
            continue
        names = ("node", "node.exe", "npm", "npm.cmd", "npx", "npx.cmd")
        if any((Path(part) / n).is_file() for n in names):
            print(f"stripping Node dir from PATH: {part}", flush=True)
            continue
        cleaned.append(part)
    out["PATH"] = os.pathsep.join(cleaned)
    for k in list(out):
        if k.upper().startswith("NPM_") or k in {"NODE_PATH", "NODE_OPTIONS"}:
            out.pop(k, None)
    return out


def assert_no_node(env: dict) -> None:
    for name in ("node", "npm", "npx"):
        found = shutil.which(name, path=env.get("PATH"))
        if found:
            raise SystemExit(f"Node binary still on PATH after strip: {found}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    ap.add_argument("--outside", type=Path, required=True, help="directory outside the checkout for venv + dist")
    ap.add_argument("--python", default=sys.executable)
    args = ap.parse_args()
    root = args.root.resolve()
    outside = args.outside.resolve()
    try:
        outside.relative_to(root)
        raise SystemExit(f"--outside {outside} is inside the checkout {root}")
    except ValueError:
        pass
    studio = root / "sdk" / "python" / "algoverse" / "_studio" / "index.html"
    if not studio.is_file():
        raise SystemExit(f"Studio is not built: missing {studio} (run: cd studio && npm run build)")

    outside.mkdir(parents=True, exist_ok=True)
    dist = outside / "dist"
    if dist.exists():
        shutil.rmtree(dist)
    dist.mkdir()

    # Build using the checkout interpreter (may use network only to get `build`).
    build_venv = outside / "build-venv"
    if build_venv.exists():
        shutil.rmtree(build_venv)
    run([args.python, "-m", "venv", str(build_venv)])
    if os.name == "nt":
        build_py = build_venv / "Scripts" / "python.exe"
        pip = [str(build_py), "-m", "pip"]
    else:
        build_py = build_venv / "bin" / "python"
        pip = [str(build_py), "-m", "pip"]
    run([*pip, "install", "--upgrade", "pip", "build", "setuptools", "wheel"])
    run([str(build_py), "-m", "build", "--outdir", str(dist)], cwd=str(root / "sdk" / "python"))
    wheels = list(dist.glob("algoverse-*.whl"))
    sdists = list(dist.glob("algoverse-*.tar.gz"))
    if len(wheels) != 1 or len(sdists) != 1:
        raise SystemExit(f"expected one wheel and one sdist in {dist}, got {wheels} {sdists}")
    wheel, sdist = wheels[0], sdists[0]
    print("wheel", wheel.name, "sdist", sdist.name)

    # The artifacts must contain the Studio.
    with zipfile.ZipFile(wheel) as z:
        names = z.namelist()
    if not any(n.startswith("algoverse/_studio/") and n.endswith("index.html") for n in names):
        raise SystemExit("wheel is missing algoverse/_studio/index.html")
    with tarfile.open(sdist, "r:gz") as t:
        tnames = t.getnames()
    if not any(n.endswith("algoverse/_studio/index.html") for n in tnames):
        raise SystemExit("sdist is missing algoverse/_studio/index.html")
    # The legacy viewer is public API too, and ships its own prebuilt player.
    for name in ("index.html", "player.js", "styles.css"):
        member = f"algoverse/viewer/dist/{name}"
        if member not in names:
            raise SystemExit(f"wheel is missing {member}")
        if not any(n.endswith(member) for n in tnames):
            raise SystemExit(f"sdist is missing {member}")

    # Clean venv outside the checkout, no Node, offline install.
    venv = outside / "venv"
    if venv.exists():
        shutil.rmtree(venv)
    run([args.python, "-m", "venv", str(venv)])
    if os.name == "nt":
        vpy = venv / "Scripts" / "python.exe"
    else:
        vpy = venv / "bin" / "python"
    env = path_without_node(os.environ.copy())
    # Do not carry a checkout PYTHONPATH into the clean install.
    env.pop("PYTHONPATH", None)
    env["ALGOVERSE_OPEN"] = "0"
    env["ALGOVERSE_QUIET"] = "1"
    assert_no_node(env)
    run([str(vpy), "-m", "pip", "install", "--no-index", "--find-links", str(dist), "algoverse"], env=env)

    work = outside / "work"
    work.mkdir(exist_ok=True)
    script = work / "add.py"
    script.write_text("def add(a, b):\n    return a + b\n\nif __name__ == '__main__':\n    print(add(2, 40))\n", encoding="utf-8")
    trace = work / "add.avtrace"

    def cli(*args: str, check: bool = True) -> subprocess.CompletedProcess:
        argv = [str(vpy), "-m", "algoverse", *args]
        # Linux: enter a new net namespace when possible so the run is really offline.
        if os.name != "nt" and shutil.which("unshare"):
            probe = subprocess.run(["unshare", "-n", "true"], check=False, capture_output=True)
            if probe.returncode == 0:
                argv = ["unshare", "-n", *argv]
        return run(argv, env=env, cwd=str(work), check=check)

    # The installed commands themselves: ``-m`` working does not show that they start.
    for command in ("algoverse", "algoverse-viewer"):
        run([str(vpy.parent / (command + (".exe" if os.name == "nt" else ""))), "--help"], env=env, cwd=str(work))

    doctor = cli("doctor")
    inspect = subprocess.run([str(vpy), "-c", "import algoverse, inspect; print(algoverse.__version__, algoverse.__file__)"], check=True, env=env, capture_output=True, text=True)
    print("installed", inspect.stdout.strip())
    if "sdk/python" in inspect.stdout.replace("\\", "/"):
        raise SystemExit("clean install still imported the checkout copy")
    cli("run", "--save", str(trace), str(script))
    if not trace.is_file():
        raise SystemExit(f"run did not write {trace}")
    cli("inspect", str(trace))
    html = work / "add.html"
    cli("export", "--html", "-o", str(html), str(trace))
    if b"__AV_TRACE__" not in html.read_bytes():
        raise SystemExit("export HTML missing __AV_TRACE__")
    opened = work / "opened.html"
    cli("open", str(trace), "--no-browser", "--out", str(opened))
    if not opened.is_file():
        raise SystemExit("open --no-browser did not write HTML")
    print("VERIFY OK", wheel, sdist)
    print(f"doctor exit {doctor.returncode}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
