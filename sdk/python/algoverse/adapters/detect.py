"""Map a source path to a language id (extension first, then a shebang)."""
from __future__ import annotations

from pathlib import Path

EXTENSIONS: dict[str, str] = {
    ".py": "python",
    ".pyw": "python",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".hh": "cpp",
    ".hxx": "cpp",
    ".java": "java",
    ".go": "go",
    ".rs": "rust",
    ".cs": "csharp",
}

_SHEBANG = {
    "python": "python",
    "python3": "python",
    "node": "javascript",
    "nodejs": "javascript",
}


def detect_language(path: Path) -> str | None:
    ext = path.suffix.lower()
    if ext in EXTENSIONS:
        return EXTENSIONS[ext]
    try:
        first = path.read_bytes().split(b"\n", 1)[0].decode("utf-8", "replace")
    except OSError:
        return None
    if first.startswith("#!"):
        token = first[2:].strip().split()[-1]
        name = token.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
        return _SHEBANG.get(name)
    return None
