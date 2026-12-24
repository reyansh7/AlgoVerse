"""A text of the program is recorded as its UTF-8, or as opaque: never as escapes,
and never read byte by byte as Latin-1."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_objects import c_string
from algoverse.adapters.cxx_values import CUT_TEXT, NOT_TEXT, scalar_value
from algoverse.adapters.gdbmi import libstd_string, parse_gdb_value

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")

E_ACUTE, EURO, SMILE = "\u00e9", "\u20ac", "\U0001f600"


@pytest.mark.parametrize("printed,expected", [
    (r'"\303\251"', E_ACUTE),
    ('"' + E_ACUTE + '"', E_ACUTE),
    (r'"\342\202\254\360\237\230\200"', EURO + SMILE),
    (r'"a\n\t\\\"b\001\e"', 'a\n\t\\"b\x01\x1b'),
    ('""', ""),
    (r'"x\377\200"', NOT_TEXT),
    (r'"\q"', NOT_TEXT),
    ('"one", "two"', NOT_TEXT),
    (r'0x7ff6 <msg> "\303\251"', E_ACUTE),
    (r'0x55 "\377"', NOT_TEXT),
    (r'"abc\303"...', CUT_TEXT),
])
def test_a_printed_string_is_decoded_as_bytes(printed, expected):
    assert parse_gdb_value(printed) == expected


def test_a_char_array_and_a_std_string_count_bytes():
    assert c_string(r'"a\n\303\251\000\000"') == "a\n" + E_ACUTE
    assert c_string(r'"\303\251\303"...') == E_ACUTE  # the cut fell inside a character
    assert c_string(r'"\377\000"') == NOT_TEXT
    dump = r'{_M_dataplus = {_M_p = 0x5f "\303\251x"}, _M_string_length = %d}'
    assert libstd_string(dump % 3) == E_ACUTE + "x"
    assert libstd_string(dump % 2) == E_ACUTE
    assert libstd_string(dump % 1) == NOT_TEXT  # half a character is no text


def test_a_byte_outside_ascii_is_not_a_character():
    assert scalar_value("97 'a'", "char") == "a"
    assert scalar_value(r"-61 '\303'", "char") == NOT_TEXT


PROGRAM = """#include <cstdio>
#include <map>
#include <string>
#include <utility>
#include <vector>
int main() {
    std::string s = "\\xc3\\xa9\\xe2\\x82\\xac\\xf0\\x9f\\x98\\x80";
    char buf[8] = "a\\n\\xc3\\xa9";
    const char* p = "\\xc3\\xa9";
    std::vector<std::string> words{"\\xc4\\x81"};
    std::string bad = "x\\xff";
    char one = '\\xe9';
    char letter = 'q';
    char cells[2] = {'z', '\\xe9'};
    std::vector<char> mixed{'m', '\\xc3'};
    char32_t wide = U'\\u00e9';
    std::pair<char, std::string> both{'\\xff', "\\xc3\\xa9"};
    char* raw = buf;
    std::string& same = s;
    std::map<int, const char*> byId{{1, p}};
    std::printf("%d\\n", (int)(s.size() + bad.size() + words.size()) + buf[0] + p[0] + one + letter + cells[0] + mixed[0] + (int)wide + both.first + *raw + (int)same.size() + byId[1][0]);
    return 0;
}
"""


@needs_cxx
def test_a_program_records_its_texts(tmp_path):
    (tmp_path / "t.cpp").write_text(PROGRAM)
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0, run.stderr[-800:]
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    named = {e["name"]: e["v"] for e in events if e["k"] == "var.set"}
    assert named["s"] == {"t": "str", "v": E_ACUTE + EURO + SMILE}, named
    assert named["buf"] == {"t": "str", "v": "a\n" + E_ACUTE + "\0" * 3}, named  # the whole array
    assert named["p"]["v"] == E_ACUTE, named
    assert named["same"]["v"] == E_ACUTE + EURO + SMILE, named
    [entries] = [e["snap"]["entries"] for e in events if e["k"] == "obj.new" and e["snap"]["kind"] == "dict"]
    assert entries == [[{"t": "int", "v": 1}, {"t": "str", "v": E_ACUTE}]], entries
    words = [e["snap"].get("items") for e in events if e["k"] in {"obj.new", "obj.mut"} and "snap" in e]
    assert [{"t": "str", "v": "\u0101"}] in words, words
    for name in ("bad", "one", "cells"):
        assert named[name] == NOT_TEXT, (name, named)
    assert named["letter"] == {"t": "str", "v": "q"}
    assert named["wide"] == {"t": "int", "v": 233}, named
    details = [e["detail"] for e in events if e["k"] == "gap"]
    assert details == ["a text holds bytes that are not UTF-8 and is shown as opaque"], details
    assert events[-1]["complete"] is False  # ``bad`` holds no text
    recorded = json.dumps([e.get("v") or e.get("snap") for e in events], ensure_ascii=False)
    assert "\\303" not in recorded and "\u00c3" not in recorded, recorded
