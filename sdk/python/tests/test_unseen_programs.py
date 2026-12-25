"""Regressions found by ``benchmarks/unseen``: stdio parity, schema, and values against ground truth."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path

import pytest

BENCH = Path(__file__).resolve().parents[3] / "benchmarks" / "unseen"
pytest.importorskip("jsonschema")
if not BENCH.is_dir():
    pytest.skip("benchmark sources are not part of this checkout", allow_module_level=True)
_spec = importlib.util.spec_from_file_location("unseen_run", BENCH / "run.py")
assert _spec is not None and _spec.loader is not None
bench = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bench)


def _toolchain(lang: str) -> None:
    from algoverse.adapters.c import find_gdb
    from algoverse.adapters.cpp import find_cxx
    from algoverse.adapters.java import find_javac

    if lang == "cpp" and not (find_cxx() and find_gdb()):
        pytest.skip("g++ or gdb not found")
    if lang == "java" and not find_javac():
        pytest.skip("javac not found")


def _check(lang: str, name: str, source: str, stdin: str = "") -> dict:
    _toolchain(lang)
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(bench.SDK)}
    return bench.check(lang, name, source, stdin, env)


@pytest.mark.parametrize("lang,name", [
    ("py", "uncaught"),  # the traceback was swallowed
    ("py", "slice_ops"),
    ("cpp", "union_find"),  # a vector member leaked a placeholder id
    ("cpp", "templates_overload"),  # f<T> calls were not stepped into
    ("cpp", "mutual_recursion"),  # bool return values were dropped
    ("cpp", "binary_search_stdin"),  # `return f(...)` lost its value
    ("cpp", "stderr_interleaved"),  # a debugger record leaked into stdout
    ("cpp", "exceptions"),
    ("java", "bubble"),  # a passed array was a second object
    ("java", "exceptions"),
    ("java", "linked_reverse"),
])
def test_unseen_program(lang: str, name: str) -> None:
    source, stdin = next((s, i) for n, s, i in bench.programs(lang) if n == name)
    assert _check(lang, name, source, stdin)["fail"] == []


@pytest.mark.parametrize("lang,source", [
    ("cpp", "#include <vector>\nvoid f(std::vector<int>& r) {\n    r[299] = 1;\n}\nint main() {\n    std::vector<int> r(300, 0);\n    f(r);\n}\n"),
    ("java", "public class Main {\n    static void f(int[] r) {\n        r[299] = 1;\n    }\n    public static void main(String[] args) {\n        f(new int[300]);\n    }\n}\n"),
    ("cpp", "#include <deque>\n#include <map>\n#include <string>\n#include <vector>\nvoid f() {}\nint main() {\n    int a[300] = {0};\n    a[299] = 1;\n    f();\n}\n"),
    ("cpp", "#include <deque>\n#include <map>\n#include <string>\n#include <vector>\nvoid f() {}\nint main() {\n    std::deque<int> a(300, 1);\n    a[299] = 2;\n    f();\n}\n"),
    ("cpp", "#include <deque>\n#include <map>\n#include <string>\n#include <vector>\nvoid f() {}\nint main() {\n    std::string a(300, 'x');\n    a[299] = 'y';\n    f();\n}\n"),
    ("cpp", "#include <deque>\n#include <map>\n#include <string>\n#include <vector>\nvoid f() {}\nint main() {\n    std::map<int, int> a;\n    for (int i = 0; i < 300; i++) a[i] = i;\n    f();\n}\n"),
    ("java", "import java.util.*;\npublic class Main {\n    static void f() {}\n    public static void main(String[] args) {\n        Map<Integer, Integer> a = new HashMap<>();\n        for (int i = 0; i < 300; i++) a.put(i, i);\n        f();\n    }\n}\n"),
])
def test_container_over_the_cap_is_reported_incomplete(lang: str, source: str, tmp_path: Path) -> None:
    result = _check(lang, "cap", source)
    assert result["fail"] == ["incomplete"], json.dumps(result)


def test_cpp_segfault_keeps_the_native_exit_status() -> None:
    source = "int f(int* p) {\n    return *p;\n}\nint main() {\n    return f(nullptr);\n}\n"
    assert _check("cpp", "segfault", source)["fail"] == []


def test_java_without_main_says_what_to_do(tmp_path: Path) -> None:
    _toolchain("java")
    from algoverse.adapters.java import compile_java, find_javac

    script = tmp_path / "Solution.java"
    script.write_text("class Solution {\n    public int add(int a, int b) { return a + b; }\n}\n", encoding="utf-8")
    javac = find_javac()
    assert javac is not None
    main, errors = compile_java(javac, script, tmp_path / "out")
    assert main is None and "no main method" in errors[0]


def test_a_difference_report_carries_no_environment_from_a_crash_log(tmp_path):
    """The report is committed or uploaded; a JVM crash log lists the whole environment below its header."""
    (tmp_path / "hs_err_pid7.log").write_text(
        "#\n# A fatal error has been detected by the Java Runtime Environment:\n"
        f"# An error report file is saved as:\n# {tmp_path / 'hs_err_pid7.log'}\n#\n"
        "Environment Variables:\nPATH=/opt/private/bin\nAPI_TOKEN=do-not-publish\nUSERNAME=someone\n", encoding="utf-8")
    report = bench.differed(tmp_path, (0, b"1\n", b""), (134, b"", f"crashed in {tmp_path}\n".encode()))
    text = json.dumps(report)
    assert "fatal error" in report["crash_log"]
    assert "do-not-publish" not in text and "someone" not in text and "/opt/private" not in text, text
    assert str(tmp_path) not in report["crash_log"] + report["traced"]["stderr"], text
    assert report["traced"]["exit"] == 134 and report["untraced"]["stdout"] == "1\n"


def test_an_uploaded_excerpt_carries_no_secret_and_no_folder_of_any_kind(tmp_path, monkeypatch):
    monkeypatch.setenv("CI_JOB_TOKEN", "tkn-4f9a8b7c6d")
    monkeypatch.setenv("USERNAME", "somebody")
    said = (b"Studio: http://127.0.0.1:5/#session=1&token=AbC123def456\n"
            b"Authorization: Bearer zzz999secret\n"
            b"leaked tkn-4f9a8b7c6d for somebody\n"
            b'  File "/opt/hostedtoolcache/Python/3.13/lib/python3.13/runpy.py", line 1\n'
            b"  at D:\\a\\Other\\place\\tool.exe and C:/tools/x/gdb.exe\n"
            b"ratio 1/2/3 and/or n/a </p>\n")
    report = bench.differed(tmp_path, (0, b"1\n", b""), (1, b"", said))["traced"]["stderr"]
    for secret in ("AbC123def456", "zzz999secret", "tkn-4f9a8b7c6d", "somebody", "hostedtoolcache", "Other", "tools"):
        assert secret not in report, report
    for kept in ("runpy.py", "tool.exe", "gdb.exe", "ratio 1/2/3 and/or n/a </p>"):
        assert kept in report, report


@pytest.mark.parametrize("fail_at", ["native", "trace"])
def test_a_failure_line_in_the_report_names_no_local_folder(fail_at, tmp_path, monkeypatch):
    """Compiler and tracer messages carry paths, and the failure line is in the same uploaded report."""
    home = str(Path.home())
    if fail_at == "native":
        monkeypatch.setattr(bench, "native", lambda *a: (_ for _ in ()).throw(RuntimeError(f"{home}/tools/javac failed on {bench.REPO}")))
    else:  # the traced run ends without writing a trace
        monkeypatch.setattr(bench, "native", lambda *a: (0, b"", b"", 0.1))
        monkeypatch.setattr(bench, "run", lambda *a, **k: (0, b"", f"algoverse: cannot read {home}/x in {bench.REPO}\n".encode(), 0.1))
    report = json.dumps(bench.check("py", "p", "pass\n", "", {}))
    assert home not in report and str(bench.REPO) not in report, report
    assert "<home>" in report and "<repo>" in report, report
