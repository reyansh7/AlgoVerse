"""Call a Solution method with locally supplied JSON cases.

A value is passed through as JSON decoded it. An object ``{"type": "ListNode"
| "TreeNode", "value": ...}`` builds that structure. ``value`` for a tree is a
level-order list, with null for a missing child. The user's source is not
modified. If that file defines ``ListNode`` or ``TreeNode``, those classes are
used.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next


class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right


def load_call_cases(path: Path) -> tuple[str, str, list[dict]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not data.get("cases"):
        raise ValueError("call cases need a class or method and a non-empty cases list")
    method = str(data.get("method") or "")
    cls = str(data.get("class") or "Solution")
    if not method:
        raise ValueError("call cases need a method name")
    cases = []
    for i, item in enumerate(data["cases"], start=1):
        if not isinstance(item, dict) or "args" not in item or "output" not in item:
            raise ValueError(f"case {i} needs args and output")
        cases.append({
            "name": str(item.get("name") or f"case {i}"),
            "class": str(item.get("class") or cls),
            "method": str(item.get("method") or method),
            "args": item["args"],
            "output": item["output"],
        })
    return cls, method, cases


def _list_cls(ns: dict):
    return ns.get("ListNode", ListNode)


def _tree_cls(ns: dict):
    return ns.get("TreeNode", TreeNode)


def build(spec, ns: dict | None = None):
    ns = ns or {}
    if isinstance(spec, dict) and spec.get("type") == "ListNode":
        cls = _list_cls(ns)
        head = None
        for val in reversed(list(spec.get("value") or [])):
            head = cls(val, head)
        return head
    if isinstance(spec, dict) and spec.get("type") == "TreeNode":
        level = list(spec.get("value") or [])
        cls = _tree_cls(ns)
        if not level or level[0] is None:
            return None
        root = cls(level[0])
        queue = [root]
        i = 1
        while queue and i < len(level):
            node = queue.pop(0)
            if i < len(level) and level[i] is not None:
                node.left = cls(level[i])
                queue.append(node.left)
            i += 1
            if i < len(level) and level[i] is not None:
                node.right = cls(level[i])
                queue.append(node.right)
            i += 1
        return root
    if isinstance(spec, list):
        return [build(item, ns) for item in spec]
    return spec


def dump(value):
    name = type(value).__name__ if value is not None else ""
    if name == "ListNode":
        out = []
        seen = set()
        while value is not None and id(value) not in seen:
            seen.add(id(value))
            out.append(value.val)
            value = value.next
        return {"type": "ListNode", "value": out}
    if name == "TreeNode":
        level: list[Any] = []
        queue = [value]
        while queue:
            node = queue.pop(0)
            if node is None:
                level.append(None)
                continue
            level.append(node.val)
            queue.append(node.left)
            queue.append(node.right)
        while level and level[-1] is None:
            level.pop()
        return {"type": "TreeNode", "value": level}
    if isinstance(value, list):
        return [dump(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    raise TypeError(f"cannot encode {name or type(value).__name__}")


def run_one(script: Path, case: dict) -> dict:
    ns: dict = {"__name__": script.stem}
    exec(compile(script.read_text(encoding="utf-8"), str(script), "exec"), ns, ns)
    cls_name = case["class"]
    if cls_name in ns:
        fn = getattr(ns[cls_name](), case["method"])
    else:
        fn = ns[case["method"]]
    got = fn(*[build(arg, ns) for arg in case["args"]])
    actual = dump(got)
    return {"name": case["name"], "ok": actual == case["output"], "actual": actual, "expected": case["output"]}
