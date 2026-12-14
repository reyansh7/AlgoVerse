"""Optional holds its value or nothing, like C++ std::optional."""
from __future__ import annotations

import pytest

from algoverse.adapters.java import find_javac
from test_native_value_capture import _record

PROGRAM = """import java.util.*;
public class Main {
    public static void main(String[] args) {
        Optional<String> name = Optional.of("ada");
        Optional<String> nobody = Optional.empty();
        OptionalInt count = OptionalInt.of(5);
        OptionalLong big = OptionalLong.empty();
        OptionalDouble ratio = OptionalDouble.of(0.5);
        System.out.println(name.get() + nobody.isPresent() + count.getAsInt() + big.isPresent() + ratio.getAsDouble());
    }
}
"""


@pytest.mark.skipif(not find_javac(), reason="needs a JDK")
def test_optionals_show_what_they_hold(tmp_path):
    events, _ = _record(tmp_path, "Main.java", PROGRAM)
    assert not [e["detail"] for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
    objects = {e["oid"]: e["snap"] for e in events if e["k"] == "obj.new"}
    held = {e["name"]: [c["v"] for c in objects[e["v"]["oid"]]["items"]] for e in events
            if e["k"] == "var.set" and e["v"]["t"] == "ref" and e["v"]["oid"] in objects}
    assert {k: held[k] for k in ("name", "nobody", "count", "big", "ratio")} == {
        "name": ["ada"], "nobody": [], "count": [5], "big": [], "ratio": [0.5]}
