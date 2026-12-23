"""Trace a compiled .NET program under Samsung netcoredbg's GDB/MI interface."""
from __future__ import annotations

import contextlib
import datetime
import json
import os
import re
import sys
import time
import uuid
from pathlib import Path
from typing import Any

from .gdbmi import (
    MAX_ITEMS,
    MAX_STEPS,
    EventLog,
    GdbSession,
    _exit_from,
    _fn_stem,
    _mi_quote,
    _norm_path,
    _sha256_text,
    _stop_frame,
    _stop_reason,
    _unwrap_frames,
    enc_value,
    is_user_frame,
    last_error,
    last_stop,
    parse_gdb_value,
)
from .processes import kill_tree


def _stem(func: str | None) -> str:
    return _fn_stem(func)


def _var_value(sess: GdbSession, expr: str) -> str | None:
    recs = sess.cmd(f"-var-create - * {_mi_quote(expr)}")
    for rec in recs:
        if rec.get("kind") == "^" and rec.get("cls") == "done":
            val = (rec.get("results") or {}).get("value")
            return None if val is None else str(val)
    return None


_FAULT_STATUS = {"System.DivideByZeroException": 0xC0000094, "System.NullReferenceException": 0xC0000005}


def _parse_int(raw: str | None) -> int | None:
    if raw is None:
        return None
    text = str(raw).strip().split()[0].rstrip(",")
    try:
        return int(text)
    except ValueError:
        return None


def _var_create(sess: GdbSession, expr: str) -> dict[str, Any] | None:
    recs = sess.cmd(f"-var-create - * {_mi_quote(expr)}")
    for rec in recs:
        if rec.get("kind") == "^" and rec.get("cls") == "done":
            return rec.get("results") or {}
    return None


def _var_delete(sess: GdbSession, var_name: str | None) -> None:
    if not var_name:
        return
    try:
        sess.cmd(f"-var-delete {var_name}")
    except Exception:  # noqa: BLE001, S110 - frees debugger memory only; a dead session shows at the next command
        pass


def _child_ints(sess: GdbSession, var_name: str) -> list[Any] | None:
    recs = sess.cmd(f"-var-list-children --all-values {var_name}")
    children: list[Any] = []
    for rec in recs:
        if rec.get("kind") != "^" or rec.get("cls") != "done":
            continue
        raw = (rec.get("results") or {}).get("children") or []
        if not isinstance(raw, list):
            return None
        for item in raw:
            child = item.get("child") if isinstance(item, dict) and "child" in item else item
            if not isinstance(child, dict):
                continue
            parsed = parse_gdb_value(str(child.get("value") or ""))
            children.append(parsed if isinstance(parsed, int) else child.get("value"))
        return children
    return None


def _index_ints(sess: GdbSession, name: str, count: int) -> list[Any] | None:
    items: list[Any] = []
    for i in range(min(count, MAX_ITEMS)):
        val = _var_value(sess, f"{name}[{i}]")
        if val is None or "Exception" in val or "error:" in val.lower():
            return items or None
        parsed = parse_gdb_value(val)
        items.append(parsed if isinstance(parsed, int) else val)
    return items


def _csharp_list(sess: GdbSession, name: str, raw: str) -> list[Any] | None:
    import re

    compact = " ".join((raw or "").split())
    if not compact or compact in {"null", "0"}:
        return None
    # Pretty arrays that already include elements: {int[4] {4, 1, 3, 2}} or {4, 1, 3, 2}
    m = re.search(r"\{(?:int\[\d+\]\s*)?\{([^}]*)\}\s*\}$", compact)
    if not m:
        m = re.search(r"^\{(\s*-?\d+(?:\s*,\s*-?\d+)*)\s*\}$", compact)
    if m and "Exception" not in compact:
        inner = m.group(1).strip()
        if inner:
            try:
                return [int(x.strip()) for x in inner.split(",") if x.strip()]
            except ValueError:
                pass
        else:
            return []

    is_list = "List<" in compact
    is_array = bool(re.search(r"int\[\d*\]", compact)) or "[]" in compact
    if not is_list and not is_array:
        return None

    # netcoredbg pretty-prints arrays as {int[4]} (no elements, no .Length).
    # -var-create reports numchild and -var-list-children returns the items;
    # xs[i] also works. List<T> still uses .Count + index.
    created = _var_create(sess, name)
    if created:
        typ = str(created.get("type") or "")
        value = str(created.get("value") or compact)
        var_name = str(created.get("name") or "")
        count = _parse_int(str(created.get("numchild") or ""))
        mlen = re.search(r"\[(\d+)\]", value) or re.search(r"\[(\d+)\]", typ)
        if mlen:
            count = int(mlen.group(1))
        if count is None and is_list:
            count = _parse_int(_var_value(sess, f"{name}.Count"))
        items = None
        if var_name and count and count > 0:
            items = _child_ints(sess, var_name)
            if items is None or len(items) < min(count, MAX_ITEMS):
                items = _index_ints(sess, name, count)
        elif var_name and count == 0:
            items = []
        _var_delete(sess, var_name)
        if items is not None:
            return items[:MAX_ITEMS]

    count = _parse_int(_var_value(sess, f"{name}.Count"))
    if count is None:
        count = _parse_int(_var_value(sess, f"{name}.Length"))
    if count is None or count < 0:
        return None
    return _index_ints(sess, name, count)


def _entry_fields(sess: GdbSession, expr: str) -> dict[str, str] | None:
    created = _var_create(sess, expr)
    if not created:
        return None
    var_name = str(created.get("name") or "")
    try:
        recs = sess.cmd(f"-var-list-children --all-values {var_name}")
        fields: dict[str, str] = {}
        for rec in recs:
            if rec.get("kind") != "^" or rec.get("cls") != "done":
                continue
            raw = (rec.get("results") or {}).get("children") or []
            if not isinstance(raw, list):
                return None
            for item in raw:
                child = item.get("child") if isinstance(item, dict) and "child" in item else item
                if isinstance(child, dict) and child.get("exp"):
                    fields[str(child["exp"])] = str(child.get("value") or "")
            return fields
        return None
    finally:
        _var_delete(sess, var_name)


def _csharp_dict(sess: GdbSession, name: str, raw: str) -> list[tuple[Any, Any]] | None:
    """Live Dictionary entries from `_entries[0.._count)`, skipping the free list.

    A walk that does not account for every live slot is refused.
    """
    if "Dictionary<" not in raw:
        return None
    count = _parse_int(_var_value(sess, f"{name}._count"))
    if count is None or count < 0:
        return None
    if count == 0:
        return []
    if count > MAX_ITEMS:
        return None
    free_count = _parse_int(_var_value(sess, f"{name}._freeCount"))
    if free_count is None or free_count < 0 or free_count > count:
        return None
    cursor = _parse_int(_var_value(sess, f"{name}._freeList"))
    free: set[int] = set()
    for _ in range(free_count):
        if cursor is None or cursor < 0 or cursor >= count or cursor in free:
            return None
        free.add(cursor)
        fields = _entry_fields(sess, f"{name}._entries[{cursor}]")
        if not fields:
            return None
        cursor = _parse_int(fields.get("next"))
    entries: list[tuple[Any, Any]] = []
    for index in range(count):
        if index in free:
            continue
        fields = _entry_fields(sess, f"{name}._entries[{index}]")
        if not fields or "key" not in fields or "value" not in fields:
            return None
        key = parse_gdb_value(fields["key"])
        val = parse_gdb_value(fields["value"])
        if isinstance(key, list) or isinstance(val, list):
            return None
        entries.append((key, val))
    if len(entries) != count - free_count:
        return None
    return entries


def _scalar_text(raw: str) -> tuple[bool, Any]:
    """(True, value) when the debugger's text is the whole value; never a guess."""
    if raw in ("true", "false"):
        return True, raw == "true"
    if raw == "null":
        return True, None
    if re.fullmatch(r"-?\d+", raw):
        return True, int(raw)
    if re.fullmatch(r"-?\d+\.\d+(E[+-]?\d+)?", raw):
        return True, float(raw)
    if len(raw) >= 2 and raw[0] == raw[-1] == '"' and "\\" not in raw:
        return True, raw[1:-1]
    return False, None


def _declared(src_lines: list[str], name: str, line: int) -> bool:
    """False while every declaration of the name is at or below ``line``."""
    if not re.fullmatch(r"\w+", name):
        return True
    pattern = re.compile(rf"(?<![\w.])(?!return\b|case\b|new\b)[A-Za-z_][\w<>\[\],.]*\s+{name}\b\s*(?:[=;,)]|in\b)")
    found = next((i for i, text in enumerate(src_lines, 1) if pattern.search(text)), None)
    return found is None or found < line


def trace_csharp(
    *,
    netcoredbg: str,
    binary: Path,
    source: Path,
    argv: list[str],
    out: Path,
    runtime: str,
    env: dict[str, str] | None = None,
    errors_to: Path | None = None,
) -> int:
    src_text = source.read_text(encoding="utf-8", errors="replace")
    user_files = {_norm_path(str(source.resolve()))}
    log = EventLog()
    log.add("session", "observed", {
        "schema": "algoverse.ir",
        "version": "1.0",
        "session": str(uuid.uuid4()),
        "created": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
        "producer": {
            "lang": "csharp",
            "runtime": runtime,
            "adapter": "algoverse-csharp",
            "adapter_version": "0.2.0b2",
            "backend": "netcoredbg-mi",
            "capabilities": ["frames", "lines", "var.set", "obj.mut:reconstructed", "exceptions"],
        },
        "clock": {"unit": "ns", "kind": "monotonic"},
        "requires": [],
        "options": {"detail": "lines", "scope": "files", "lens": False},
        "limits": {"max_events": MAX_STEPS, "values": {"depth": 3, "items": MAX_ITEMS, "str_len": 200}},
        "entry": str(source.resolve()),
    })
    log.add("source", "observed", {
        "fid": 1,
        "path": str(source.resolve()),
        "sha256": _sha256_text(src_text),
        "lang": "csharp",
        "text": src_text,
    })
    log.add("checkpoint", "reconstructed", {"objects": [], "lanes": []})
    log.add("lane.start", "observed", {"lane": 0, "kind": "main", "name": "main"})
    src_lines = src_text.splitlines()

    sess = GdbSession(
        gdb=netcoredbg,
        binary=binary,
        args=argv,
        launch=[netcoredbg, "--interpreter=mi", "--", str(binary), *argv],
        env=env,
    )
    outcome = "return"
    exit_code = 0
    uncaught = False
    frames_open: dict[str, int] = {}
    pending_return: dict[str, Any] = {}
    last_user_stack: list[str] = []
    last_line_at: dict[int, int] = {}
    objects: dict[str, Any] = {}
    missed: set[str] = set()
    next_oid = 1
    next_fr = 1
    raised = False
    handled = False
    budget = float(os.environ.get("ALGOVERSE_RUN_TIMEOUT") or 0)
    deadline = time.monotonic() + budget if budget > 0 else None
    timed_out = False
    unhandled = False
    crash_status = 0xE0434352  # what .NET exits with for an unhandled exception
    copied = 0

    def copy_errors() -> None:
        nonlocal copied
        if errors_to is None:
            return
        data = errors_to.read_bytes()[copied:]
        if data:
            copied += len(data)
            sys.stderr.flush()
            sys.stderr.buffer.write(data)
            sys.stderr.flush()

    def run(command: str) -> list[dict[str, Any]]:
        """Resume the program. Only the user's --timeout limits how long it runs."""
        nonlocal timed_out
        left = 24 * 3600.0 if deadline is None else max(0.01, deadline - time.monotonic())
        with contextlib.redirect_stdout(sys.stderr) if unhandled else contextlib.nullcontext():
            recs = sess.cmd(command, running=True, timeout=left)
        copy_errors()
        if deadline is not None and time.monotonic() >= deadline and not last_stop(recs):
            timed_out = True
            raise TimeoutError
        return recs

    try:
        sess.start()
        sess.cmd("-break-exception-insert throw *")
        recs = run("-exec-run")
        code = _exit_from(recs)
        if code is not None and _stop_reason(last_stop(recs)).startswith("exited"):
            exit_code = code
            recs = []

        def list_frames() -> list[dict[str, Any]]:
            r = sess.cmd("-stack-list-frames")
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    return _unwrap_frames((rec.get("results") or {}).get("stack"))
            return []

        def list_vars() -> list[dict[str, Any]]:
            r = sess.cmd("-stack-list-variables --all-values")
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    variables = (rec.get("results") or {}).get("variables") or []
                    if isinstance(variables, list):
                        return [item for item in variables if isinstance(item, dict) and item.get("name")]
            return []

        def loc_of(fr: dict[str, Any]) -> dict[str, int]:
            try:
                line = int(fr.get("line") or 0)
            except (TypeError, ValueError):
                line = 0
            return {"f": 1, "l": line} if line else {"f": 1}

        def source_line(fr: dict[str, Any]) -> str:
            try:
                line = int(fr.get("line") or 0)
            except (TypeError, ValueError):
                return ""
            if 1 <= line <= len(src_lines):
                return src_lines[line - 1]
            return ""

        def frame_key(fr: dict[str, Any]) -> str:
            return _stem(fr.get("func"))

        def user_stack(frames: list[dict[str, Any]]) -> list[dict[str, Any]]:
            return [f for f in frames if is_user_frame(f, user_files)]

        def snapshot_lists(fr_id: int, variables: list[dict[str, Any]], loc: dict[str, int]) -> None:
            nonlocal next_oid

            def publish_dict(bound: str, entries: list[tuple[Any, Any]]) -> None:
                nonlocal next_oid
                encoded = [[enc_value(key), enc_value(val)] for key, val in entries]
                snap = {"kind": "dict", "entries": encoded, "len": len(entries)}
                key = f"{fr_id}:{bound}"
                current = {json.dumps(enc_value(k), sort_keys=True): (k, v) for k, v in entries}
                if key not in objects:
                    oid = next_oid
                    next_oid += 1
                    objects[key] = {"oid": oid, "map": current}
                    log.add("obj.new", "reconstructed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "gen": 1,
                        "type": {"name": "Dictionary", "kind": "dict"}, "snap": snap,
                    })
                    log.add("var.set", "observed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                        "name": bound, "v": {"t": "ref", "oid": oid},
                    })
                    return
                oid = objects[key]["oid"]
                old = objects[key]["map"]
                if old == current:
                    return
                for ident, (k, v) in current.items():
                    prev = old.get(ident)
                    if prev is None:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                            "op": "set", "path": [enc_value(k)], "v": enc_value(v),
                        })
                    elif prev[1] != v:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                            "op": "set", "path": [enc_value(k)], "v": enc_value(v), "old": enc_value(prev[1]),
                        })
                for ident, (k, v) in old.items():
                    if ident not in current:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                            "op": "delete", "path": [enc_value(k)], "old": enc_value(v),
                        })
                objects[key]["map"] = current

            for item in variables:
                name = str(item.get("name") or "")
                raw = str(item.get("value") or "")
                if not name or name.startswith("_"):
                    continue
                if "Dictionary<" in raw:
                    entries = _csharp_dict(sess, name, raw)
                    if entries is not None:
                        publish_dict(name, entries)
                    # A dictionary also answers .Count and an indexer; it is never a list.
                    continue
                items = _csharp_list(sess, name, raw)
                if items is None:
                    continue
                key = f"{fr_id}:{name}"
                items_enc = [enc_value(x) for x in items[:MAX_ITEMS]]
                if "items" not in objects.get(key, {}):
                    # New name, or the name now holds a different kind of object.
                    oid = next_oid
                    next_oid += 1
                    objects[key] = {"oid": oid, "items": items}
                    log.add("obj.new", "reconstructed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "gen": 1,
                        "type": {"name": "list", "kind": "list"},
                        "snap": {"kind": "list", "items": items_enc, "len": len(items)},
                    })
                else:
                    old = objects[key]["items"]
                    oid = objects[key]["oid"]
                    if old != items:
                        # Same length: one write per changed slot. Otherwise one replace.
                        n = len(items) if len(old) == len(items) else 0
                        for i in range(min(n, MAX_ITEMS)):
                            ov = old[i] if i < len(old) else None
                            nv = items[i] if i < len(items) else None
                            if ov != nv:
                                rec: dict[str, Any] = {
                                    "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                                    "op": "set", "path": [i], "v": enc_value(nv),
                                }
                                if ov is not None:
                                    rec["old"] = enc_value(ov)
                                log.add("obj.mut", "reconstructed", rec)
                        objects[key]["items"] = items
                        if len(old) != len(items):
                            log.add("obj.mut", "reconstructed", {
                                "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "op": "replace",
                                "snap": {"kind": "list", "items": items_enc, "len": len(items)},
                            })

        def sync_frames(frames: list[dict[str, Any]]) -> list[dict[str, Any]]:
            nonlocal next_fr
            users = user_stack(frames)
            keys = [frame_key(f) for f in users]
            prev_root = list(reversed(last_user_stack))
            new_root = list(reversed(keys))
            common = 0
            while common < len(prev_root) and common < len(new_root) and prev_root[common] == new_root[common]:
                common += 1
            for name in list(reversed(prev_root[common:])):
                fr_id = frames_open.pop(name, None)
                if fr_id is None:
                    continue
                ret = pending_return.pop(name, None)
                payload: dict[str, Any] = {"lane": 0, "fr": fr_id, "how": "return"}
                if ret is not None:
                    payload["v"] = enc_value(ret)
                log.add("frame.exit", "observed", payload)
            for name in new_root[common:]:
                fr = next((f for f in users if frame_key(f) == name), {})
                fr_id = next_fr
                next_fr += 1
                frames_open[name] = fr_id
                log.add("frame.enter", "observed", {
                    "lane": 0, "fr": fr_id,
                    "fn": {"name": name, "qualname": name, "fid": 1, "line": int(fr.get("line") or 0) or 1},
                    "args": [],
                    "loc": loc_of(fr),
                })
            last_user_stack[:] = keys
            return users

        def harvest_return(top: dict[str, Any]) -> None:
            text = source_line(top).strip()
            if not text.startswith("return"):
                return
            expr = text[len("return"):].strip().rstrip(";").strip()
            if not expr:
                return
            raw = _var_value(sess, expr)
            parsed = parse_gdb_value(raw) if raw is not None else None
            if isinstance(parsed, (int, float, bool)) or parsed is None:
                pending_return[frame_key(top)] = parsed if parsed is not None else _parse_int(raw)

        current = recs
        steps = 0
        while steps < MAX_STEPS:
            if deadline is not None and time.monotonic() >= deadline:
                timed_out = True
                raise TimeoutError
            stop = last_stop(current)
            reason = _stop_reason(stop)
            results = (stop.get("results") or {}) if stop else {}
            if reason in {"exited-normally", "exited", "exited-signalled"} or (
                _exit_from(current) is not None and reason.startswith("exited")
            ):
                maybe = _exit_from(current)
                if maybe is not None:
                    exit_code = maybe
                if reason == "exited-signalled":
                    uncaught = True
                    exit_code = exit_code or 1
                break
            if last_error(current) and not stop:
                msg = last_error(current) or ""
                if "outermost" in msg.lower() or "0x80004005" in msg or "0x80070057" in msg:
                    current = run("-exec-continue")
                    continue
                log.add("diag", "observed", {
                    "level": "error", "code": "netcoredbg_error", "message": msg,
                    "component": "adapter",
                    "data": {"category": "runtime", "certainty": "confirmed"},
                })
                break

            if reason == "exception-received":
                stage = str(results.get("exception-stage") or "")
                name = str(results.get("exception-name") or "Exception")
                msg = str(results.get("exception") or "")
                frame = _stop_frame(stop)
                if stage == "unhandled":
                    # What the runtime prints from here on is its crash report,
                    # and the debugger will report exit status 0 for the crash.
                    unhandled = uncaught = True
                if stage in {"throw", ""}:
                    # A fault the processor raised keeps its own Windows status;
                    # the same type thrown by a statement does not.
                    thrown = source_line(frame) if is_user_frame(frame, user_files) else "throw"
                    crash_status = 0xE0434352 if re.search(r"\bthrow\b", thrown) else _FAULT_STATUS.get(name, 0xE0434352)
                if stage in {"throw", ""} and not raised:
                    log.add("exc.raise", "observed", {
                        "lane": 0,
                        "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                        "loc": loc_of(frame) if is_user_frame(frame, user_files) else {"f": 1},
                        "exc": {"type": name, "msg": msg or "throw"},
                    })
                    raised = True
                if stage in {"catch", "user-unhandled"} and raised and not handled and stage == "catch":
                    handled = True
                    log.add("exc.handled", "observed", {
                        "lane": 0,
                        "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                        "loc": loc_of(frame) if is_user_frame(frame, user_files) else {"f": 1}, "exc": {"type": "exception"}})

            frames = list_frames()
            if not frames:
                frame = _stop_frame(stop)
                if frame:
                    frames = [frame]
            users = sync_frames(frames)
            current_frame = frames[0] if frames else _stop_frame(stop)
            in_user = bool(current_frame and is_user_frame(current_frame, user_files))
            top_user = users[0] if users else None

            if in_user and top_user:
                fr_id = frames_open.get(frame_key(top_user), 0)
                loc = loc_of(top_user)
                line_no = loc.get("l")
                if line_no and last_line_at.get(fr_id) != line_no:
                    log.add("line", "observed", {"lane": 0, "fr": fr_id, "loc": loc})
                    last_line_at[fr_id] = line_no
                # netcoredbg lists a method's locals from its first line, holding
                # zeroes until the declaration runs.
                variables = [v for v in list_vars() if _declared(src_lines, str(v.get("name")), int(line_no or 0))]
                snapshot_lists(fr_id, variables, loc)
                for item in variables:
                    name = str(item.get("name") or "")
                    raw = str(item.get("value") or "")
                    if not name or name.startswith(("_", "$")) or f"{fr_id}:{name}" in objects:
                        continue
                    ok, value = _scalar_text(raw)
                    if ok:
                        encoded_value = enc_value(value)
                        key = f"var:{fr_id}:{name}"
                        if objects.get(key) != json.dumps(encoded_value):
                            objects[key] = json.dumps(encoded_value)
                            log.add("var.set", "observed", {
                                "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                                "name": name, "v": encoded_value,
                            })
                    else:
                        missed.add(name)

            steps += 1
            if in_user and top_user:
                text = source_line(top_user).strip()
                is_return = text.startswith("return")
                if is_return:
                    harvest_return(top_user)
                if is_return and len(users) <= 1:
                    current = run("-exec-continue")
                elif is_return:
                    current = run("-exec-finish")
                    # finish often has no return-value; keep harvested locals
                else:
                    current = run("-exec-step")
            else:
                current = run("-exec-finish")
                if last_error(current) and not last_stop(current):
                    current = run("-exec-continue")

            # After a throw, if we land back in user code, the exception was handled.
            if raised and not handled:
                nxt = last_stop(current)
                if nxt and _stop_reason(nxt) not in {"exception-received", "exited", "exited-signalled"}:
                    nframe = _stop_frame(nxt)
                    if nframe and is_user_frame(nframe, user_files):
                        log.add("exc.handled", "observed", {
                            "lane": 0,
                            "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                            "loc": loc_of(nframe), "exc": {"type": "exception"}})
                        handled = True
        else:
            log.add("gap", "observed", {
                "lane": 0, "reason": "max_events", "scope": "events",
                "detail": f"stopped after {MAX_STEPS} debugger steps",
            })
            # Recording stops here; the program still runs to its own end.
            current = run("-exec-continue")
            while _stop_reason(last_stop(current)) == "exception-received":
                if str(((last_stop(current) or {}).get("results") or {}).get("exception-stage")) == "unhandled":
                    unhandled = uncaught = True
                current = run("-exec-continue")
            exit_code = _exit_from(current) or 0
    except TimeoutError:
        exit_code = 124
        sys.stderr.write(f"algoverse: stopped the program after {budget:g}s (--timeout); the recording holds what ran until then\n")
        log.add("gap", "observed", {
            "lane": 0, "reason": "timeout", "scope": "events",
            "detail": f"stopped the program after {budget:g}s (--timeout)",
        })
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"algoverse: ERROR tracer stopped: {type(exc).__name__}: {exc}. The recording is incomplete.\n")
        log.add("diag", "observed", {
            "level": "error", "code": "tracer_error", "message": str(exc),
            "component": "adapter",
            "data": {"category": "runtime", "certainty": "confirmed"},
        })
        exit_code = exit_code or 1
    finally:
        try:
            if timed_out and sess.proc is not None:  # the debuggee is netcoredbg's child
                kill_tree(sess.proc)
            sess.close()
        except Exception:  # noqa: BLE001, S110 - teardown: the outcome is decided and the recording is still to be written
            pass
        copy_errors()
    if unhandled and exit_code == 0 and not timed_out:
        # The status .NET gives an unhandled exception.
        exit_code = crash_status if os.name == "nt" else 134

    for name, fr_id in reversed(list(frames_open.items())):
        ret = pending_return.get(name)
        payload = {"lane": 0, "fr": fr_id, "how": "return"}
        if ret is not None:
            payload["v"] = enc_value(ret)
        log.add("frame.exit", "observed", payload)
    log.add("lane.end", "observed", {"lane": 0})
    if timed_out:
        outcome = "timeout"
    elif uncaught:
        outcome = "exception"
    if missed:
        log.add("gap", "observed", {
            "lane": 0, "reason": "unsupported", "scope": "objects",
            "detail": f"these locals are not recorded: {', '.join(sorted(missed))}",
        })
    complete = not any(e.get("k") == "gap" for e in log.events)
    log.add("session.end", "observed", {
        "outcome": outcome, "complete": complete,
        "events": len(log.events) + 1, "dropped": 0, "exit_code": exit_code,
    })
    log.save(out)
    return int(exit_code)
