"""Which target rustc builds for on Windows: GDB cannot read an MSVC binary's symbols."""
from __future__ import annotations

import subprocess

import pytest

from algoverse.adapters import rust


@pytest.mark.parametrize("machine, expected", [("AMD64", "x86_64-pc-windows-gnu"), ("ARM64", "aarch64-pc-windows-gnu")])
@pytest.mark.parametrize("slow", [True, False])
def test_windows_builds_for_gnu_even_when_rustc_is_slow_to_answer(tmp_path, monkeypatch, slow, machine, expected) -> None:
    targets: list[str | None] = []

    def answer(cmd, **kwargs):
        # A cold runner: the first rustc call can take longer than a short timeout.
        if slow and kwargs["timeout"] < 60:
            raise subprocess.TimeoutExpired(cmd, kwargs["timeout"])
        if slow:
            raise OSError("rustc did not answer")
        return subprocess.CompletedProcess(cmd, 0, f"rustc 1.0\nhost: {expected.replace('gnu', 'msvc')}\n", "")

    def built(rustc, script, out_dir, *, target=None):
        targets.append(target)
        return None, ["ERROR compile error: stop here"]

    monkeypatch.setattr(rust.sys, "platform", "win32")
    monkeypatch.setattr(rust.platform, "machine", lambda: machine)
    monkeypatch.setattr(rust.subprocess, "run", answer)
    monkeypatch.setattr(rust, "compile_rust", built)
    monkeypatch.setattr(rust, "find_rustc", lambda: "rustc")
    monkeypatch.setattr(rust, "find_gdb", lambda: "gdb")
    source = tmp_path / "a.rs"
    source.write_text("fn main() {}\n", encoding="utf-8")

    rust.run_rust(source, [], save=str(tmp_path / "t.avtrace"), open_browser=False)

    assert targets[0] == expected
