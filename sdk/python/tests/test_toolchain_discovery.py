"""Toolchain discovery (M9): no manual staging-directory configuration is needed.

The search order is documented in ``algoverse/adapters/tools.py``. These tests build fake
tool trees in a temp dir and assert which rule finds them; nothing here runs a real compiler.
"""
from __future__ import annotations

import os
import stat
import sys

import pytest

from algoverse.adapters import tools


def _fake(path, body="#!/bin/sh\necho 'fake 9.9.9'\n"):
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt" and path.suffix == "":
        path = path.with_suffix(".cmd")
        body = "@echo off\r\necho fake 9.9.9\r\n"
    path.write_text(body, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return path


@pytest.fixture(autouse=True)
def clean(monkeypatch, tmp_path):
    for k in list(os.environ):
        if k.startswith("ALGOVERSE_") and k not in ("ALGOVERSE_HOME",):
            monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("ALGOVERSE_CONFIG", str(tmp_path / "config.toml"))
    monkeypatch.setenv("PATH", str(tmp_path / "emptybin"))
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("USERPROFILE", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    _forget()
    yield
    # What was discovered with an empty PATH must not reach later tests.
    _forget()


def _forget():
    tools._CFG_CACHE = None
    tools._NEWEST.clear()
    tools._WORKING.clear()
    tools._TOOLCHAIN.clear()
    tools._GDB_OK.clear()


def test_env_override_beats_everything(tmp_path, monkeypatch):
    pinned = _fake(tmp_path / "x" / "mytool")
    other = _fake(tmp_path / "bin2" / "mytool")
    monkeypatch.setenv("PATH", str(other.parent))
    monkeypatch.setenv("ALGOVERSE_MYTOOL", str(pinned))
    assert tools.which("mytool", env_var="ALGOVERSE_MYTOOL") == str(pinned)


def test_path_is_searched(tmp_path, monkeypatch):
    t = _fake(tmp_path / "bin2" / "mytool")
    monkeypatch.setenv("PATH", str(t.parent))
    found = tools.which("mytool")
    assert found is not None
    assert os.path.normcase(found) == os.path.normcase(str(t))


def test_toolchain_dir_layouts(tmp_path, monkeypatch):
    base = tmp_path / "tc"
    cases = {"a1": "node_modules/.bin", "a2": "bin", "a3": "cargo/bin", "a4": "w64devkit/bin", "a5": "dotnet",
             "a6": "netcoredbg", "a7": "go/bin", "a8": "jdk-21/bin", "a9": ""}
    for tool, sub in cases.items():
        _fake(base / sub / tool) if sub else _fake(base / tool)
    monkeypatch.setenv("ALGOVERSE_TOOLCHAIN_DIR", str(base))
    for tool in cases:
        got = tools.which(tool)
        assert got and os.path.basename(got).split(".")[0] == tool, tool
    where = tools.where_found("a2")
    assert where is not None
    assert where.startswith("toolchain dir")


def test_several_toolchain_dirs_and_config_file(tmp_path, monkeypatch):
    d1, d2 = tmp_path / "one", tmp_path / "two"
    _fake(d1 / "bin" / "alpha")
    _fake(d2 / "bin" / "beta")
    cfg = tmp_path / "config.toml"
    cfg.write_text(f'[toolchains]\ndirs = ["{d2.as_posix()}"]\n', encoding="utf-8")
    monkeypatch.setenv("ALGOVERSE_TOOLCHAIN_DIR", str(d1))
    assert tools.which("alpha") and tools.which("beta")
    assert [p.name for p in tools.toolchain_dirs()][:2] == ["one", "two"]


def test_config_tools_table_pins_a_binary(tmp_path):
    t = _fake(tmp_path / "somewhere" / "gdb")
    (tmp_path / "config.toml").write_text(f'[tools]\ngdb = "{t.as_posix()}"\n', encoding="utf-8")
    assert tools.which("gdb") == str(t)


def test_add_toolchain_dir_roundtrip(tmp_path):
    d = tmp_path / "tc"
    d.mkdir()
    p = tools.add_toolchain_dir(str(d))
    assert p.is_file()
    assert str(d) in [str(x) for x in tools.toolchain_dirs()]
    tools.add_toolchain_dir(str(d))  # idempotent
    assert tools.load_config()["toolchains"]["dirs"].count(str(d)) == 1


def test_default_user_toolchain_dir(tmp_path, monkeypatch):
    home = tmp_path / "home"
    _fake(home / ".algoverse" / "toolchains" / "bin" / "gamma")
    monkeypatch.setattr(tools.Path, "home", classmethod(lambda cls: home))
    assert tools.which("gamma")


def test_standard_locations_cargo_go_java_dotnet(tmp_path, monkeypatch):
    home = tmp_path / "home"
    monkeypatch.setattr(tools.Path, "home", classmethod(lambda cls: home))
    _fake(home / ".cargo" / "bin" / "rustc")
    _fake(home / "go" / "bin" / "dlv")
    jh = tmp_path / "jdk"
    _fake(jh / "bin" / "javac")
    monkeypatch.setenv("JAVA_HOME", str(jh))
    dr = tmp_path / "dn"
    _fake(dr / "dotnet")
    monkeypatch.setenv("DOTNET_ROOT", str(dr))
    gp = tmp_path / "gopath"
    _fake(gp / "bin" / "gofmt")
    monkeypatch.setenv("GOPATH", str(gp))
    for name in ("rustc", "dlv", "javac", "dotnet", "gofmt"):
        assert tools.which(name), name
        where = tools.where_found(name)
        assert where is not None, name
        assert where.startswith("standard location"), name


def test_missing_tool_is_none(tmp_path):
    assert tools.which("definitely-not-a-real-tool-xyz") is None
    assert tools.which_all("definitely-not-a-real-tool-xyz") == []


def test_bad_config_never_raises(tmp_path):
    (tmp_path / "config.toml").write_text("this is [[[ not toml", encoding="utf-8")
    assert tools.load_config() == {}
    assert tools.which("nope-nope") is None


def test_pe_bitness_detector(tmp_path):
    exe = tmp_path / "x64.exe"
    pe = bytearray(b"MZ" + b"\0" * 0x3A + (0x40).to_bytes(4, "little"))
    pe += b"PE\0\0" + (0x8664).to_bytes(2, "little") + b"\0" * 32
    exe.write_bytes(bytes(pe))
    assert tools.pe_is_64bit(str(exe)) is True
    pe32 = bytearray(pe)
    pe32[0x44:0x46] = (0x14C).to_bytes(2, "little")
    exe.write_bytes(bytes(pe32))
    assert tools.pe_is_64bit(str(exe)) is False
    exe.write_bytes(b"not a pe")
    assert tools.pe_is_64bit(str(exe)) is None


@pytest.mark.skipif(sys.platform == "win32", reason="shell-script fake versions")
def test_newest_prefers_highest_version(tmp_path, monkeypatch):
    old = _fake(tmp_path / "old" / "gcc", "#!/bin/sh\necho 'gcc (GCC) 6.3.0'\n")
    new = _fake(tmp_path / "tc" / "bin" / "gcc", "#!/bin/sh\necho 'gcc (GCC) 14.2.0'\n")
    monkeypatch.setenv("PATH", str(old.parent))
    monkeypatch.setenv("ALGOVERSE_TOOLCHAIN_DIR", str(tmp_path / "tc"))
    # Production discovery still searches /usr/bin and the other standard roots.
    # This test only has the two fakes; a real system gcc must not win on version.
    monkeypatch.setattr(tools, "standard_roots", lambda name: [])
    assert tools.newest(("gcc",), env_var="ALGOVERSE_CC") == str(new)
    monkeypatch.setenv("ALGOVERSE_CC", str(old))
    tools._NEWEST.clear()
    assert tools.newest(("gcc",), env_var="ALGOVERSE_CC") == str(old)


def test_compatible_compiler_skips_a_newer_binary_gdb_cannot_run(monkeypatch):
    """Clang 20 can sort above gcc and still be the wrong toolchain."""
    monkeypatch.setattr(tools, "_rank_compilers", lambda names, env_var: ["clang-new", "gcc-old"])
    probes = {"clang-new": "clang-bin", "gcc-old": "gcc-bin"}

    def kept(compiler, lang):
        assert lang == "cpp"
        return probes[compiler], "dir"

    monkeypatch.setattr(tools, "_kept_probe", kept)
    monkeypatch.setattr(tools.shutil, "rmtree", lambda *a, **k: None)
    monkeypatch.setattr(tools, "which_all", lambda name, **k: [("gdb", "PATH")] if name == "gdb" else [])

    def runs(gdb, binary, cache_key=None):
        return binary == "gcc-bin"

    monkeypatch.setattr(tools, "gdb_can_start", runs)
    assert tools.compatible_compiler(("g++", "clang++"), lang="cpp", env_var="ALGOVERSE_CXX") == "gcc-old"


def test_compatible_compiler_skips_a_binary_that_does_not_link(monkeypatch):
    monkeypatch.setattr(tools, "_rank_compilers", lambda names, env_var: ["clang-new", "gcc-old"])

    def kept(compiler, lang):
        if compiler == "clang-new":
            return None
        return "gcc-bin", "dir"

    monkeypatch.setattr(tools, "_kept_probe", kept)
    monkeypatch.setattr(tools.shutil, "rmtree", lambda *a, **k: None)
    monkeypatch.setattr(tools, "which_all", lambda name, **k: [("gdb", "PATH")] if name == "gdb" else [])
    monkeypatch.setattr(tools, "gdb_can_start", lambda gdb, binary, cache_key=None: True)
    assert tools.compatible_compiler(("g++", "clang++"), lang="cpp", env_var="ALGOVERSE_CXX") == "gcc-old"


def test_doctor_reports_how_each_tool_was_found(tmp_path, monkeypatch):
    from algoverse import doctor
    rep = doctor.report()
    assert "config" in rep and rep["config"]["path"].endswith("config.toml")
    for lang in rep["languages"]:
        if lang["status"] == "missing":
            assert lang.get("hint"), lang["id"]

