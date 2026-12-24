"""Compilation cache: same source is reused, a change or a local include is not."""
import os
from pathlib import Path

from algoverse.adapters.compile_cache import artifact_key, cached_compile


def test_local_include_is_not_cached(tmp_path: Path):
    src = tmp_path / "a.cpp"
    src.write_text('#include "mine.h"\nint main(){return 0;}\n', encoding="utf-8")
    assert artifact_key(src.read_bytes(), cc="g++", std="c++17", flags=("-g", "-O0")) is None


def test_changed_source_is_a_different_key(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("algoverse.adapters.compile_cache.compiler_version", lambda cc: "test-cc 1")
    a = artifact_key(b"int main(){return 0;}\n", cc="g++", std="c++17", flags=("-g", "-O0"))
    b = artifact_key(b"int main(){return 1;}\n", cc="g++", std="c++17", flags=("-g", "-O0"))
    c = artifact_key(b"int main(){return 0;}\n", cc="g++", std="c++20", flags=("-g", "-O0"))
    assert a and b and c
    assert a != b
    assert a != c


def test_second_build_reuses_the_binary(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("algoverse.adapters.compile_cache.compiler_version", lambda cc: "test-cc 1")
    monkeypatch.setattr("algoverse.adapters.compile_cache.cache_dir", lambda: tmp_path / "cache")
    script = tmp_path / "main.cpp"
    script.write_text("int main(){return 0;}\n", encoding="utf-8")
    calls = {"n": 0}

    def build(dest: Path) -> bool:
        calls["n"] += 1
        dest.write_bytes(b"binary")
        return True

    first = tmp_path / "out1" / "main.exe"
    second = tmp_path / "out2" / "main.exe"
    ok1, hit1 = cached_compile("g++", script, first, std="c++17", build=build)
    ok2, hit2 = cached_compile("g++", script, second, std="c++17", build=build)
    assert (ok1, hit1) == (True, False)
    assert (ok2, hit2) == (True, True)
    assert calls["n"] == 1
    assert second.read_bytes() == b"binary"


def test_class_directory_is_reused(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("algoverse.adapters.compile_cache.compiler_version", lambda cc: "javac-test")
    monkeypatch.setattr("algoverse.adapters.compile_cache.cache_dir", lambda: tmp_path / "cache")
    from algoverse.adapters.compile_cache import cached_classes

    script = tmp_path / "Main.java"
    script.write_text("class Main { public static void main(String[] a) {} }\n", encoding="utf-8")
    calls = {"n": 0}

    def build(dest: Path) -> bool:
        calls["n"] += 1
        (dest / "Main.class").write_bytes(b"class")
        return True

    first = tmp_path / "out1"
    second = tmp_path / "out2"
    ok1, hit1 = cached_classes("javac", script, first, std="java", flags=("-g",), build=build)
    ok2, hit2 = cached_classes("javac", script, second, std="java", flags=("-g",), build=build)
    assert (ok1, hit1, ok2, hit2) == (True, False, True, True)
    assert calls["n"] == 1
    assert (second / "Main.class").read_bytes() == b"class"


def test_a_pair_stays_a_tuple_and_a_nested_vector_stays_a_list():
    from algoverse.adapters.cxx_containers import _cxx_cell
    from algoverse.adapters.gdbmi import _plain_items

    assert _cxx_cell({"first": 1, "second": 2}) == (1, 2)
    assert _plain_items([(1, 2), [1, 2]]) == [(1, 2), [1, 2]]
    # What a tuple cannot hold, a container, is recorded as a list of the pair's parts.
    assert _plain_items([(1, [2, 3])]) == [[1, [2, 3]]]


def test_vector_bool_bits_are_unpacked_from_the_start_offset():
    from algoverse.adapters.cxx_containers import _bits_from_words

    assert _bits_from_words([0b1011], 0, 4, 64) == [1, 1, 0, 1]
    assert _bits_from_words([0b1011], 1, 2, 64) == [1, 0]
    assert _bits_from_words([1 << 63, 1], 63, 2, 64) == [1, 1]


def test_failed_build_is_not_stored(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("algoverse.adapters.compile_cache.compiler_version", lambda cc: "test-cc 1")
    monkeypatch.setattr("algoverse.adapters.compile_cache.cache_dir", lambda: tmp_path / "cache")
    script = tmp_path / "bad.cpp"
    script.write_text("int main(){return 0;}\n", encoding="utf-8")
    calls = {"n": 0}

    def build(dest: Path) -> bool:
        calls["n"] += 1
        return False

    dest = tmp_path / "out" / "bad.exe"
    ok, hit = cached_compile("g++", script, dest, std="c++17", build=build)
    ok2, hit2 = cached_compile("g++", script, dest, std="c++17", build=build)
    assert (ok, hit, ok2, hit2) == (False, False, False, False)
    assert calls["n"] == 2


def _patch_cache(monkeypatch, tmp_path: Path):
    monkeypatch.setattr("algoverse.adapters.compile_cache.compiler_version", lambda cc: "dotnet-test")
    monkeypatch.setattr("algoverse.adapters.compile_cache.cache_dir", lambda: tmp_path / "cache")


def test_csharp_file_build_reuses_the_output_directory(tmp_path: Path, monkeypatch):
    _patch_cache(monkeypatch, tmp_path)
    monkeypatch.setattr("algoverse.adapters.csharp.find_dotnet", lambda: "dotnet")
    from algoverse.adapters.csharp import compile_csharp

    script = tmp_path / "Program.cs"
    script.write_text("class Program { static void Main() {} }\n", encoding="utf-8")
    calls = {"n": 0}

    def fake_run(cmd, **kwargs):
        calls["n"] += 1
        dest = Path(cmd[cmd.index("-o") + 1])
        dest.mkdir(parents=True, exist_ok=True)
        (dest / ("Program.exe" if os.name == "nt" else "Program")).write_bytes(b"exe")  # the apphost
        (dest / "Program.dll").write_bytes(b"dll")

        class Result:
            returncode = 0
            stdout = ""
            stderr = ""

        return Result()

    monkeypatch.setattr("algoverse.adapters.csharp.subprocess.run", fake_run)
    exe1, err1 = compile_csharp("dotnet", script, tmp_path / "out1")
    exe2, err2 = compile_csharp("dotnet", script, tmp_path / "out2")
    assert err1 == [] and err2 == []
    assert exe1 is not None and exe2 is not None
    assert calls["n"] == 1
    assert exe2.read_bytes() == b"exe"
    assert (tmp_path / "out2" / "Program.dll").read_bytes() == b"dll"


def test_csharp_sibling_and_failure_are_not_reused(tmp_path: Path, monkeypatch):
    _patch_cache(monkeypatch, tmp_path)
    monkeypatch.setattr("algoverse.adapters.csharp.find_dotnet", lambda: "dotnet")
    from algoverse.adapters.csharp import compile_csharp

    script = tmp_path / "Program.cs"
    script.write_text("class Program { static void Main() {} }\n", encoding="utf-8")
    (tmp_path / "Other.cs").write_text("class Other {}\n", encoding="utf-8")
    calls = {"n": 0}

    def fake_run(cmd, **kwargs):
        calls["n"] += 1
        dest = Path(cmd[cmd.index("-o") + 1])
        dest.mkdir(parents=True, exist_ok=True)
        (dest / ("Program.exe" if os.name == "nt" else "Program")).write_bytes(b"exe")  # the apphost

        class Result:
            returncode = 0
            stdout = ""
            stderr = ""

        return Result()

    monkeypatch.setattr("algoverse.adapters.csharp.subprocess.run", fake_run)
    compile_csharp("dotnet", script, tmp_path / "a")
    compile_csharp("dotnet", script, tmp_path / "b")
    assert calls["n"] == 2

    alone = tmp_path / "solo" / "Bad.cs"
    alone.parent.mkdir()
    alone.write_text("class Bad { static void Main() { int x = }\n", encoding="utf-8")

    def fail_run(cmd, **kwargs):
        calls["n"] += 1

        class Result:
            returncode = 1
            stdout = ""
            stderr = "Bad.cs(1,1): error CS1002: ; expected"

        return Result()

    monkeypatch.setattr("algoverse.adapters.csharp.subprocess.run", fail_run)
    before = calls["n"]
    exe, err = compile_csharp("dotnet", alone, tmp_path / "bad1")
    exe2, err2 = compile_csharp("dotnet", alone, tmp_path / "bad2")
    assert exe is None and exe2 is None
    assert err and err2
    assert calls["n"] == before + 2


def test_typescript_file_build_reuses_the_emitted_javascript(tmp_path: Path, monkeypatch):
    _patch_cache(monkeypatch, tmp_path)
    from algoverse.adapters.typescript import compile_typescript

    script = tmp_path / "map.ts"
    script.write_text("const a = new Map<string, number>(); a.set('a', 1);\n", encoding="utf-8")
    calls = {"n": 0}

    def fake_run(cmd, **kwargs):
        calls["n"] += 1
        dest = Path(cmd[cmd.index("--outDir") + 1])
        dest.mkdir(parents=True, exist_ok=True)
        (dest / "map.js").write_text("compiled\n", encoding="utf-8")
        (dest / "map.js.map").write_text("{}", encoding="utf-8")

        class Result:
            returncode = 0
            stdout = ""
            stderr = ""

        return Result()

    monkeypatch.setattr("algoverse.adapters.typescript.subprocess.run", fake_run)
    js1, err1, hit1 = compile_typescript("tsc", script, tmp_path / "out1")
    js2, err2, hit2 = compile_typescript("tsc", script, tmp_path / "out2")
    assert err1 == [] and err2 == []
    assert hit1 is False and hit2 is True
    assert js1 is not None and js2 is not None
    assert calls["n"] == 1
    assert js2.read_text(encoding="utf-8") == "compiled\n"
    assert js2.with_suffix(".js.map").read_text(encoding="utf-8") == "{}"


def test_typescript_sibling_import_and_failure_are_not_reused(tmp_path: Path, monkeypatch):
    _patch_cache(monkeypatch, tmp_path)
    from algoverse.adapters.typescript import compile_typescript

    script = tmp_path / "main.ts"
    script.write_text("import { x } from './other';\nconsole.log(x);\n", encoding="utf-8")
    calls = {"n": 0}

    def fake_run(cmd, **kwargs):
        calls["n"] += 1
        dest = Path(cmd[cmd.index("--outDir") + 1])
        dest.mkdir(parents=True, exist_ok=True)
        (dest / "main.js").write_text("once\n", encoding="utf-8")

        class Result:
            returncode = 0
            stdout = ""
            stderr = ""

        return Result()

    monkeypatch.setattr("algoverse.adapters.typescript.subprocess.run", fake_run)
    compile_typescript("tsc", script, tmp_path / "a")
    compile_typescript("tsc", script, tmp_path / "b")
    assert calls["n"] == 2

    sib = tmp_path / "pair"
    sib.mkdir()
    one = sib / "one.ts"
    one.write_text("const n = 1;\n", encoding="utf-8")
    (sib / "two.ts").write_text("const n = 2;\n", encoding="utf-8")
    compile_typescript("tsc", one, tmp_path / "c")
    compile_typescript("tsc", one, tmp_path / "d")
    assert calls["n"] == 4

    bad = tmp_path / "bad.ts"
    bad.write_text("const n = ;\n", encoding="utf-8")

    def fail_run(cmd, **kwargs):
        calls["n"] += 1

        class Result:
            returncode = 1
            stdout = ""
            stderr = "bad.ts(1,11): error TS1005: ',' expected."

        return Result()

    monkeypatch.setattr("algoverse.adapters.typescript.subprocess.run", fail_run)
    before = calls["n"]
    js, err, hit = compile_typescript("tsc", bad, tmp_path / "bad1")
    js2, err2, hit2 = compile_typescript("tsc", bad, tmp_path / "bad2")
    assert js is None and js2 is None and hit is False and hit2 is False
    assert err and err2
    assert calls["n"] == before + 2


def test_java_tracer_is_compiled_once(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("algoverse.adapters.compile_cache.compiler_version", lambda cc: "javac-test")
    monkeypatch.setattr("algoverse.adapters.compile_cache.cache_dir", lambda: tmp_path / "cache")
    from algoverse.adapters import java

    source = tmp_path / "JavaTrace.java"
    source.write_text("public class JavaTrace {}\n", encoding="utf-8")
    calls = []

    def fake_javac(cmd, **kwargs):
        calls.append(cmd)
        (Path(cmd[cmd.index("-d") + 1]) / "JavaTrace.class").write_bytes(b"class")
        return java.subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(java.subprocess, "run", fake_javac)
    for name in ("out1", "out2"):
        out = tmp_path / name
        out.mkdir()
        assert java.compile_tracer("javac", source, out) == out
        assert (out / "JavaTrace.class").read_bytes() == b"class"
    assert len(calls) == 1
