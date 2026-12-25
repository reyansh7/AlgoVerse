"""Classify a saved recording and emit a self-contained Studio HTML file (M7).

The HTML inlines the packaged Studio (CSS and the main module) the same way the
in-browser export does, so ``algoverse open`` / ``export`` work from a clean
venv with no Node. CSP is not applied to the file; blob URLs for the worker
are created when the file is opened.
"""

from __future__ import annotations

import gzip
import io
import json
import re
from pathlib import Path

# Any quote, an optional ``./`` and any spacing: how a minifier spells it is not ours to fix.
WORKER_URL_REF = re.compile(
    r"""new\s+URL\(\s*(["'`])(?:\./)?worker-[^"'`]+\.js\1\s*,\s*import\.meta\.url\s*,?\s*\)""")
WORKER_TOKEN = "%%AV_WORKER_URL%%"
_INDEX_ASSET = re.compile(r'(?:src|href)="\./assets/(index-[^"]+\.(?:js|css))"')


class TraceError(ValueError):
    """The file is missing, unreadable, empty, or not a trace we can classify."""


def studio_dir() -> Path:
    return Path(__file__).resolve().parent / "_studio"


def studio_available() -> Path | None:
    d = studio_dir()
    return d if (d / "index.html").is_file() else None


def require_studio() -> Path:
    d = studio_available()
    if d is None:
        raise TraceError(
            "the packaged Studio is missing (algoverse/_studio). "
            "Install a wheel built after `cd studio && npm run build`, or run that build in a checkout."
        )
    return d


_MAX_DECOMPRESSED = 512 * 1024 * 1024


def read_trace_text(path: Path) -> str:
    if not path.is_file():
        raise TraceError(f"file not found: {path}")
    data = path.read_bytes()
    if data.startswith(b"\x1f\x8b") or path.name.endswith(".gz"):
        try:
            # A few kilobytes can expand to gigabytes: read through a cap, as the hub caps a session.
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
                data = stream.read(_MAX_DECOMPRESSED + 1)
        except (OSError, EOFError) as exc:
            raise TraceError(f"not a valid gzip recording: {exc}") from exc
        if len(data) > _MAX_DECOMPRESSED:
            raise TraceError(f"recording larger than {_MAX_DECOMPRESSED >> 20} MiB once decompressed")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise TraceError(f"recording is not UTF-8: {exc}") from exc


def _not_json(constant: str) -> None:
    raise ValueError(f"{constant} is not JSON")


def classify_trace(text: str) -> dict:
    """Structural classification (same rules as packages/trace classify.ts)."""
    trimmed = text.lstrip("\ufeff")
    t = trimmed.strip()
    if not t:
        return {"kind": "empty"}
    if t.startswith("{"):
        try:
            obj = json.loads(t, parse_constant=_not_json)
        except (ValueError, RecursionError):  # not one JSON value, or nested past reading
            obj = None
        if isinstance(obj, dict):
            ver = obj.get("version")
            if isinstance(ver, str) and re.match(r"^0\.[0-9]+", ver) and isinstance(obj.get("events"), list):
                return {"kind": "v0", "json": t, "version": ver, "obj": obj}
    return {"kind": "ir1", "lines": trimmed.replace("\r\n", "\n").split("\n")}


def rewrite_worker_constructor(js: str, worker_url: str) -> str:
    if not WORKER_URL_REF.search(js):
        raise TraceError("could not locate the Studio worker URL in the bundle; HTML export needs a production build")
    escaped = json.dumps(worker_url)
    return WORKER_URL_REF.sub(f"new URL({escaped})", js)


def _js_string(value: str) -> str:
    return json.dumps(value).replace("<", "\\u003c")


def _asset(studio: Path, pattern_prefix: str, suffix: str) -> Path:
    assets = studio / "assets"
    if not assets.is_dir():
        raise TraceError("packaged Studio is missing its assets directory")
    html = studio / "index.html"
    if html.is_file():
        for name in _INDEX_ASSET.findall(html.read_text(encoding="utf-8")):
            if name.startswith(pattern_prefix) and name.endswith(suffix):
                path = assets / name
                if path.is_file():
                    return path
    found = sorted(assets.glob(f"{pattern_prefix}*{suffix}"))
    if len(found) != 1:
        raise TraceError(f"expected one {pattern_prefix}*{suffix} in the Studio build, found {len(found)}")
    return found[0]


def export_standalone_html(trace_text: str, *, title: str = "Algoverse replay", theme: str = "dark") -> str:
    studio = require_studio()
    css = _asset(studio, "index-", ".css").read_text(encoding="utf-8")
    js = _asset(studio, "index-", ".js").read_text(encoding="utf-8")
    # Inlined and started from a blob URL, which also works from file://, so analysis of a large
    # recording does not freeze the page.
    worker = _asset(studio, "worker-", ".js").read_text(encoding="utf-8")
    rewritten = rewrite_worker_constructor(js, WORKER_TOKEN)
    safe_title = re.sub(r"[<>&]", "", title) or "Algoverse replay"
    if theme not in ("dark", "light"):
        theme = "dark"
    boot = (
        "(() => {\n"
        f"  const workerUrl = URL.createObjectURL(new Blob([{_js_string(worker)}], {{ type: \"text/javascript\" }}));\n"
        f"  const main = {_js_string(rewritten)}.split({_js_string(WORKER_TOKEN)}).join(workerUrl);\n"
        "  const mainUrl = URL.createObjectURL(new Blob([main], { type: \"text/javascript\" }));\n"
        "  const s = document.createElement(\"script\");\n"
        "  s.type = \"module\";\n"
        "  s.src = mainUrl;\n"
        "  document.body.appendChild(s);\n"
        "})();"
    )
    css = re.sub(r"</style", "<\\\\/style", css, flags=re.I)
    return (
        "<!doctype html>\n"
        f"<html lang=\"en\" data-theme=\"{theme}\">\n"
        "  <head>\n"
        "    <meta charset=\"UTF-8\" />\n"
        "    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n"
        "    <meta name=\"color-scheme\" content=\"dark light\" />\n"
        f"    <title>{safe_title} — Algoverse</title>\n"
        f"    <style>{css}</style>\n"
        "  </head>\n"
        "  <body>\n"
        "    <div id=\"root\"></div>\n"
        f"    <script>window.__AV_TRACE__={_js_string(trace_text)};window.__AV_THEME__={_js_string(theme)};</script>\n"
        f"    <script>{boot}</script>\n"
        "  </body>\n"
        "</html>\n"
    )


# IR v1: what each kind of record must carry besides ``seq`` and ``k`` (avtrace-v1.schema.json).
# Of the header only what identifies the recording: the rest of it describes the run.
RECORD_FIELDS: dict[str, tuple[str, ...]] = {
    "session": ("schema", "version", "session"),
    "source": ("fid", "path", "sha256", "lang"),
    "session.end": ("outcome", "complete", "events", "dropped"),
    "lane.start": ("lane", "kind", "name"),
    "lane.end": ("lane",),
    "frame.enter": ("fr", "fn", "lane"),
    "frame.exit": ("fr", "how"),
    "frame.resume": ("fr", "how"),
    "line": ("fr", "loc"),
    "branch": ("fr", "loc", "dir"),
    "var.set": ("scope", "name", "v"),
    "var.del": ("scope", "name"),
    "obj.new": ("oid", "gen", "type", "snap"),
    "obj.mut": ("oid", "op"),
    "obj.free": ("oid", "gen"),
    "call.native": ("fr", "fn", "args"),
    "compare": ("fr", "loc", "op", "l", "r", "result"),
    "annotate": ("label",),
    "exc.raise": ("fr", "exc"),
    "exc.reraise": ("fr", "exc"),
    "exc.handled": ("fr", "exc"),
    "checkpoint": ("objects", "lanes"),
    "diag": ("level", "code", "message"),
    "gap": ("reason", "scope"),
}
_IR_VERSION = re.compile(r"1\.[0-9]+")
PARTIAL = "no session.end (partial recording)"


def inspect_trace(path: Path, text: str | None = None) -> dict:
    """Return a JSON-serialisable summary of a recording. Does not invent IR v1 from v0."""
    raw = text if text is not None else read_trace_text(path)
    classified = classify_trace(raw)
    out: dict = {
        "path": str(path),
        "bytes": path.stat().st_size if path.is_file() else len(raw.encode("utf-8")),
        "gzip": path.name.endswith(".gz") or (path.is_file() and path.read_bytes()[:2] == b"\x1f\x8b"),
        "kind": classified["kind"],
        "problems": [],
    }
    if classified["kind"] == "empty":
        out["problems"].append("file is empty")
        return out
    if classified["kind"] == "v0":
        obj = classified["obj"]
        events = obj.get("events") or []
        out.update({
            "format": f"legacy v0.x JSON (version {classified.get('version')})",
            "version": classified.get("version"),
            "events": len(events) if isinstance(events, list) else 0,
            "note": "C5 recognition is not applied to v0 documents; Studio replays them as reconstructed steps.",
        })
        return out
    return _inspect_ir1(out, classified["lines"])


def _inspect_ir1(out: dict, lines: list[str]) -> dict:
    events = 0
    kinds: dict[str, int] = {}
    gaps: list[str] = []
    diags = 0
    inferred = 0
    sources = 0
    lanes = set()
    header = None
    end = None
    expected = 0
    seq_problems = 0
    parse_errors = 0
    kindless = 0
    lacking: dict[str, int] = {}
    files: set = set()
    used: list = []
    for raw in lines:
        s = raw.strip()
        if not s:
            continue
        try:
            ev = json.loads(s, parse_constant=_not_json)
        except (ValueError, RecursionError):  # also an integer too long to convert
            parse_errors += 1
            continue
        if not isinstance(ev, dict):
            parse_errors += 1
            continue
        k = ev.get("k")
        seq = ev.get("seq")
        if header is not None and type(seq) is int and seq < expected:
            continue  # delivered twice: Studio ignores it
        if not isinstance(k, str):
            kindless += 1
        # A kind this release does not know is read and ignored, as any 1.x reader must.
        elif k in RECORD_FIELDS and any(name not in ev for name in RECORD_FIELDS[k]):
            lacking[k] = lacking.get(k, 0) + 1
        if k == "source" and type(ev.get("fid")) is int:
            files.add(ev["fid"])
        loc = ev.get("loc")
        if isinstance(loc, dict) and type(loc.get("f")) is int:
            used.append(loc["f"])
        if ev.get("p") == "inferred":
            inferred += 1
        if type(seq) is not int or seq != expected:
            seq_problems += 1
        expected = seq + 1 if type(seq) is int else expected + 1
        if k == "session" and header is None and not events:
            header = ev
            continue
        events += 1
        if isinstance(k, str):
            kinds[k] = kinds.get(k, 0) + 1
        if k == "gap":
            gaps.append(str(ev.get("reason") or ev.get("why") or "gap"))
        elif k == "diag":
            diags += 1
        elif k == "source":
            sources += 1
        elif k == "lane.start" and ev.get("lane") is not None:
            lanes.add(ev.get("lane"))
        elif k == "session.end":
            end = ev
    if header is None:
        out["problems"].append("first record is not an algoverse.ir session header")
    elif header.get("schema") != "algoverse.ir":
        out["problems"].append(f"unexpected schema {header.get('schema')!r}")
    else:
        version = header.get("version")
        if not (isinstance(version, str) and _IR_VERSION.fullmatch(version)):
            out["problems"].append(f"unsupported IR version {version!r} (this release reads 1.x)")
        if "requires" in header and header["requires"] != []:
            out["problems"].append(f"requires features this release does not have: {header['requires']!r}")
        wrong = [name for name, kind in (("session", str), ("created", str), ("producer", dict), ("clock", dict))
                 if name in header and not isinstance(header[name], kind)]
        if wrong:
            out["problems"].append(f"session header has the wrong type for: {', '.join(wrong)}")
    if end is None:
        out["problems"].append(PARTIAL)
    if kindless:
        out["problems"].append(f"{kindless} record(s) with no kind")
    if lacking:
        out["problems"].append("records lacking required fields: "
                               + ", ".join(f"{k} ({n})" for k, n in sorted(lacking.items())))
    # A capped recording may have dropped a source record, and says so with a gap.
    nowhere = 0 if gaps else sum(1 for f in used if f not in files)
    if nowhere:
        out["problems"].append(f"{nowhere} record(s) point into a source file the recording does not describe")
    if parse_errors:
        out["problems"].append(f"{parse_errors} unreadable NDJSON line(s)")
    if seq_problems:
        out["problems"].append(f"{seq_problems} seq discontinuities")
    if inferred:
        out["problems"].append(f"{inferred} producer event(s) marked p=inferred (producers must not emit these)")
    producer = (header or {}).get("producer") if isinstance((header or {}).get("producer"), dict) else {}
    out.update({
        "format": "IR v1 NDJSON",
        "schema": (header or {}).get("schema"),
        "version": (header or {}).get("version"),
        "session": (header or {}).get("session"),
        "producer": {
            "lang": producer.get("lang"),
            "adapter": producer.get("adapter"),
            "runtime": producer.get("runtime"),
        } if producer else {},
        "events": events,
        "kinds": dict(sorted(kinds.items())),
        "gaps": gaps,
        "diags": diags,
        "sources": sources,
        "lanes": len(lanes) or (1 if events else 0),
        "outcome": (end or {}).get("outcome") if end else None,
        "complete": bool(end and end.get("complete") is True),
    })
    return out
