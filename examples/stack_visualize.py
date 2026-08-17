"""Stack demo via TraceStack (Trace IR v0.2)."""

from __future__ import annotations

from algoverse.instrument.structures import TraceStack

if __name__ == "__main__":
    tr, st = TraceStack.tracked([], algorithm="stack_demo")
    st.push(3)
    st.push(1)
    st.push(4)
    print("pop", st.pop())
    print("trace events", len(tr.to_dict()["events"]))
    tr.save("stack_demo.trace.json")
