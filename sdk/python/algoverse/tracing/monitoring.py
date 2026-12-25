"""``sys.monitoring`` backend for CPython 3.12+ (ADR-0001).

What it observes
----------------
* Frames of in-scope code (``scope="function"``: code in user files that runs
  on the traced thread while the session is active, i.e. the decorated
  function and its user-file callees). Out-of-scope code gets ``DISABLE``.
* ``line`` / ``branch`` events (``detail="lines"``).
* ``var.set`` / ``var.del`` for names *stored* by the line that just finished,
  read back from the frame (read-only) at the next line/return boundary.
* Container mutations, **reconstructed** (``p:"reconstructed"``) by shallow,
  identity-based diffing of watched built-in containers (``list``, ``dict``,
  ``set``) that the finished line loaded and could have mutated (a store /
  delete subscript, an in-place operator, or a call to a callable that is not
  a known pure builtin).
* Exceptions raised / handled / unwinding in in-scope frames.

What it never does
------------------
* wrap, proxy, copy or rebind user objects; write ``f_locals``/``f_globals``;
* call user-defined Python code: values are encoded only for exact built-in
  types (``type(v) is int`` etc.); everything else is ``opaque``. Diffing uses
  ``is`` (identity), never ``==``/``hash`` on user objects.

Lifetime trade-off (spec section 7, an M3 validation item): the registry holds
a strong reference to each *watched built-in container* until the session
ends, plus a shallow copy of its item references as the diff baseline. User
objects are never registered (they are ``opaque`` without an ``oid``).

Threads: ``sys.monitoring`` is process-wide; callbacks from threads other
than the traced thread are ignored (``gap{scope:"lanes"}`` is emitted if
in-scope code ran there). Async/generator lanes are out of scope for M2.
"""

from __future__ import annotations

import base64
import dis
import hashlib
import operator
import os
import re
import sys
import sysconfig
from types import CodeType
import threading
import time
import bisect as _bisect
import heapq as _heapq
from array import array as _array
from collections import Counter as _Counter
from collections import OrderedDict as _OrderedDict
from collections import defaultdict as _defaultdict
from collections import deque as _deque
from typing import Any, Callable, Sequence, cast

# Absent before 3.12, where this backend is not selected.
_mon: Any = getattr(sys, "monitoring", None)
_getframe = sys._getframe  # noqa: SLF001 - the documented way to reach the user frame
_get_ident = threading.get_ident
_is = operator.is_
_now = time.perf_counter_ns
_MISSING = object()
_MAX_SAFE = 2**53 - 1
_CONTAINERS = (list, dict, set)
_SCALAR_TYPES = (type(None), bool, int, float, str, bytes)

_PKG_DIR = os.path.normcase(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Builtins that never mutate their arguments (user dunders they might invoke
# run in user files and are traced on their own). Calls to anything else mark
# the line "dirty" so the loaded containers are diffed afterwards.
import builtins as _builtins
from .loops import python_one_line_loop
from ..notice import notice

_PURE_CALLABLES: set[int] = set()
for _name in ("len", "range", "abs", "isinstance", "issubclass", "min", "max", "sum", "sorted",
              "enumerate", "zip", "reversed", "any", "all", "print", "str", "int", "float", "bool",
              "tuple", "list", "set", "frozenset", "dict", "repr", "hash", "id", "type", "iter",
              "map", "filter", "divmod", "pow", "round", "chr", "ord", "hex", "bin", "oct", "format",
              "callable", "getattr", "hasattr"):
    _obj = getattr(_builtins, _name, None)
    if _obj is not None:
        _PURE_CALLABLES.add(id(_obj))
for _m in (_deque.index, _deque.count, _deque.copy, list.index, list.count, list.copy, dict.get, dict.keys, dict.values, dict.items, dict.copy,
           set.copy, tuple.index, tuple.count, str.join, str.format, str.split, str.strip, str.lower,
           str.upper, str.startswith, str.endswith, str.replace):
    _PURE_CALLABLES.add(id(_m))

# Library operations whose internal steps are not visible to a Python tracer.
# The call is recorded; the container diff still supplies the before/after state.
# Nothing here wraps or replaces the user's function.
_LIB_CALLS: dict[int, str] = {}
for _mod, _names in (
    (_heapq, ("heappush", "heappop", "heapreplace", "heappushpop", "heapify")),
    (_bisect, ("insort", "insort_left", "insort_right")),
):
    for _n in _names:
        _fn = getattr(_mod, _n, None)
        if _fn is not None:
            _LIB_CALLS[id(_fn)] = f"{_mod.__name__}.{_n}"
for _n in ("append", "appendleft", "pop", "popleft", "extend", "extendleft"):
    _fn = getattr(_deque, _n, None)
    if _fn is not None:
        _LIB_CALLS[id(_fn)] = f"collections.deque.{_n}"
for _n in ("sort", "reverse"):
    _fn = getattr(list, _n, None)
    if _fn is not None:
        _LIB_CALLS[id(_fn)] = f"list.{_n}"
# A lookup that does not mutate the container. dict.get is a C method, so the
# subscript tracer never sees it. Recording the call is what makes a read-only map visible.
_dict_get = getattr(dict, "get", None)
if _dict_get is not None:
    _LIB_CALLS[id(_dict_get)] = "dict.get"


def _library_call(callable_: Any) -> tuple[str, Any] | None:
    """(recorded name, container) for an allowlisted library call, else None."""
    name = _LIB_CALLS.get(id(callable_))
    if name is not None:
        return name, None
    func = getattr(callable_, "__func__", None)
    self_obj = getattr(callable_, "__self__", None)
    if func is not None and self_obj is not None:
        name = _LIB_CALLS.get(id(func))
        if name is not None:
            return name, self_obj
    return None


def _excluded_prefixes() -> tuple[str, ...]:
    out = {_PKG_DIR + os.sep}
    for key in ("stdlib", "platstdlib", "purelib", "platlib"):
        try:
            p = sysconfig.get_path(key)
        except Exception:  # noqa: BLE001
            p = None
        if p:
            out.add(os.path.normcase(os.path.abspath(p)) + os.sep)
    return tuple(sorted(out))


_EXCLUDED = _excluded_prefixes()
_SITE_MARKERS = (f"{os.sep}site-packages{os.sep}", f"{os.sep}dist-packages{os.sep}")


def _too_deep(limit: int) -> bool:
    """Whether the interpreter's own depth counter has reached ``limit``."""
    current = sys.getrecursionlimit()
    try:
        sys.setrecursionlimit(limit)  # refused when the stack is already that deep
    except RecursionError:
        return True
    sys.setrecursionlimit(current)
    return False


def _stack_depth() -> int:
    """The interpreter's depth counter, as seen by the caller of this function."""
    try:
        current = sys.getrecursionlimit()
        sys.setrecursionlimit(1)
    except RecursionError as refused:
        found = re.search(r"depth (\d+)", str(refused))
        return int(found[1]) - 1 if found else 0
    sys.setrecursionlimit(current)
    return 0


def is_user_file(filename: str) -> bool:
    if not filename or filename.startswith("<"):
        return False
    p = os.path.normcase(os.path.abspath(filename))
    # Per-user and extra site directories are libraries too; sysconfig only
    # names the interpreter's own.
    return not p.startswith(_EXCLUDED) and not any(m in p for m in _SITE_MARKERS)


def _type_name(t: type) -> str:
    try:
        mod = t.__module__
        qn = t.__qualname__
        if not isinstance(mod, str) or not isinstance(qn, str):
            return "object"
        return qn if mod == "builtins" else f"{mod}.{qn}"
    except Exception:  # noqa: BLE001
        return "object"


def _typeref(t: type) -> dict:
    if t is _deque:
        return {"name": "deque", "module": "collections", "kind": "list"}
    if t is _array:
        return {"name": "array", "module": "array", "kind": "list"}
    if t is bytearray:
        return {"name": "bytearray", "module": "builtins", "kind": "list"}
    if t is _defaultdict or t is _OrderedDict or t is _Counter:
        return {"name": t.__name__, "module": "collections", "kind": "dict"}
    if _is_named_tuple(t):
        return {"name": _type_name(t), "kind": "tuple"}
    return {"name": t.__name__, "module": "builtins", "kind": t.__name__}


# ---------------------------------------------------------------- user objects
# Instances of plain Python classes are captured as kind "object" by reading the
# instance ``__dict__`` through CPython's own getset descriptor, and only when
# that provably runs no user code (IR v1 section 6 producer rules): every class
# in the MRO is a heap type (C bases other than ``object`` -> opaque), none
# defines ``__slots__`` or replaces ``__dict__``. The descriptors below are read
# from ``type`` itself, so no metaclass ``__getattribute__`` is involved. The
# recorder keeps only a weak reference (no change to object lifetime or
# ``__del__`` timing); classes without weakref support stay opaque.
import weakref as _weakref

_GETSET = type(type.__dict__["__dict__"])
_TYPE_MRO = type.__dict__["__mro__"].__get__
_TYPE_DICT = type.__dict__["__dict__"].__get__
_TYPE_FLAGS = type.__dict__["__flags__"].__get__
def _fn_ref(info):
    """FnRef for frame.enter / checkpoints. `implicit` marks compiler-made scopes (comprehensions,
    generator expressions, module bodies: code objects named <...>) so consumers can fold them away
    without ever looking at program names."""
    d = {"name": info.name, "qualname": info.qualname, "fid": info.fid, "line": info.firstline}
    if info.name[:1] == "<":
        d["implicit"] = True
    return d


_TYPE_QUALNAME = type.__dict__["__qualname__"].__get__
_OBJ_GETATTR = object.__getattribute__
_HEAPTYPE = 1 << 9


class _SlotProbe:
    __slots__ = ("x",)


_MEMBER = type(_SlotProbe.__dict__["x"])
_obj_ok: dict[int, tuple] = {}  # id(cls) -> (cls, ok); keyed by id: hashing a class may run a metaclass __hash__


def _object_capturable(t) -> bool:
    hit = _obj_ok.get(id(t))
    if hit is not None and hit[0] is t:
        return hit[1]
    ok = True
    try:
        # A library's object (a decorator, an import hook, a logger) is not the
        # program's data.
        owner = sys.modules.get(_TYPE_DICT(t).get("__module__"))
        origin = getattr(owner, "__dict__", {}).get("__file__")
        if type(origin) is str and not is_user_file(origin):
            ok = False
        mro = _TYPE_MRO(t)
        if mro[-1] is not object:
            ok = False
        for c in mro[:-1]:
            if not (_TYPE_FLAGS(c) & _HEAPTYPE):
                ok = False
                break
            cd = _TYPE_DICT(c)
            d = cd.get("__dict__")
            if d is not None and type(d) is not _GETSET:
                ok = False
                break
        # Without a weak reference the recorder holds the object itself, which
        # is only unobservable for a class with slots and no finaliser.
        if ok and not any("__weakref__" in _TYPE_DICT(c) for c in mro[:-1]) and (
                not _slot_members(t) or any("__del__" in _TYPE_DICT(c) for c in mro[:-1])):
            ok = False
    except Exception:  # noqa: BLE001
        ok = False
    _obj_ok[id(t)] = (t, ok)
    return ok


def _obj_typeref(t) -> dict:
    name = "object"
    mod = None
    try:
        qn = _TYPE_QUALNAME(t)
        if type(qn) is str:
            name = qn
        m = _TYPE_DICT(t).get("__module__")
        if type(m) is str:
            mod = m
    except Exception:  # noqa: BLE001, S110 - a type that resists inspection keeps the default name
        pass
    return {"name": name, **({"module": mod} if mod else {}), "kind": "object"}


def _slot_members(t) -> list:
    """(name, descriptor) of every slot, base classes first. Only C descriptors."""
    found = []
    for c in reversed(_TYPE_MRO(t)[:-1]):
        for name, value in _TYPE_DICT(c).items():
            if type(value) is _MEMBER:
                found.append((name, value))
    return found


def _obj_attrs(obj):
    """(names, values) of the instance's slots and dict, or None when not capturable now."""
    ks, vs = [], []
    for name, member in _slot_members(type(obj)):
        try:
            vs.append(member.__get__(obj))
        except AttributeError:  # not assigned yet
            continue
        ks.append(name)
    try:
        d = _OBJ_GETATTR(obj, "__dict__")
    except AttributeError:
        return (ks, vs) if _slot_members(type(obj)) else None
    except Exception:  # noqa: BLE001
        return None
    if type(d) is not dict:
        return None
    for k in list(d):
        if type(k) is not str:
            return None
    return ks + list(d), vs + list(d.values())


_LINE_ENDS = re.compile(r"\r\n|\r|\n")
_PLAIN = frozenset({type(None), bool, int, float, str, bytes, complex})

# Standard-library containers read like the built-ins they stand for. Matched by
# identity, so no user metaclass ``__eq__`` or ``__hash__`` runs.
_MAPS = frozenset(map(id, (dict, _defaultdict, _OrderedDict, _Counter)))
_BUFFERS = frozenset(map(id, (_array, bytearray)))


def _is_named_tuple(t) -> bool:
    return _TYPE_MRO(t)[1:] == (tuple, object) and "_fields" in _TYPE_DICT(t)


# Each reads the underlying value without running the subclass's code.
_SCALAR_COPIES = ((int, int.__int__), (float, float.__float__), (str, str.__str__),
                  (bytes, lambda v: bytes.join(b"", (v,))))


def _scalar_base(t, v):
    """The plain value of an int/float/str/bytes subclass instance with no state of its own."""
    for base, copy in _SCALAR_COPIES:
        if t is not base and base in _TYPE_MRO(t):
            try:
                if _slot_members(t):  # may be assigned later, unseen
                    return None
                attrs = _obj_attrs(v)
                return None if attrs and attrs[0] else copy(v)
            except Exception:  # noqa: BLE001
                return None
    return None


def _unreadable(t) -> bool:
    """Whether a value of type ``t`` holds program data that an opaque value would lose."""
    if t is complex or t is memoryview:
        return True
    try:
        if _TYPE_DICT(t).get("__module__") in ("decimal", "_pydecimal", "fractions"):
            return True
        if not (_TYPE_FLAGS(t) & _HEAPTYPE):
            return False
        owner = sys.modules.get(_TYPE_DICT(t).get("__module__"))
        origin = getattr(owner, "__dict__", {}).get("__file__")
        if type(origin) is str and not is_user_file(origin):
            return False
        return any(c in (list, dict, set, tuple, _deque, int, float, str, bytes) or "__slots__" in _TYPE_DICT(c)
                   for c in _TYPE_MRO(t)[:-1]) and not _object_capturable(t)
    except Exception:  # noqa: BLE001
        return False


class _Line:
    __slots__ = ("stores", "loads", "mut", "n_subscr", "other", "hint", "aug", "loc", "call", "pair", "xl", "iter_targets", "iter_body",
                 "range_for", "fast", "inplace")

    def __init__(self) -> None:
        self.stores: list[tuple[str, str]] = []
        self.loads: list[str] = []
        self.mut = False
        self.n_subscr = 0      # STORE_SUBSCR instructions on this line
        self.other = False     # any CALL / slice / delete / in-place op that could mutate unseen
        # slot hint (see _slot_hints): [(container_name, index_fn)] or None
        self.hint: list | None = None
        self.aug = False
        self.loc: dict | None = None  # shared {"f","l"} of this line (never mutated once built)
        self.call = False  # a call-like instruction on this line (settrace marks such lines dirty)
        self.pair = False  # hint is exactly two slots of one container, not augmented (swap shape)
        self.xl: tuple = ()  # loads other than the hinted containers
        self.range_for = False  # ``for x in range(...)``: structure mode omits the induction var.set
        # ``for`` header line: the names it binds, and the lines that mean an item was bound
        self.iter_targets: frozenset = frozenset()
        self.iter_body: frozenset = frozenset()
        self.fast = None  # swap-shape lines: (container name, idx0(b), idx1(b)) evaluated at LINE-enter on the int snapshot
        # names, when the only thing on the line that can change a value is ``name op= ...``: only those can have changed
        self.inplace: tuple | None = None


class _Code:
    """What is known about one code object. Every field is set by ``_code_info``."""

    __slots__ = ("code", "fid", "lines", "jumps", "jump_if", "off_line", "for_iters", "argnames",
                 "name", "qualname", "firstline", "fast", "handler_line", "cleanup", "silent")
    code: CodeType
    fid: int
    lines: dict[int, _Line]
    jumps: dict[int, int]
    jump_if: dict[int, Any]
    off_line: dict[int, int]
    for_iters: set[int]
    argnames: tuple[str, ...]
    name: str
    qualname: str
    firstline: int
    fast: Any
    handler_line: dict[int, int]
    cleanup: frozenset[int]
    silent: frozenset[int]


class _Frame:
    __slots__ = ("fr", "info", "line", "next_line", "dirty", "keys", "vals", "bind", "pend", "receiver",
                 # settrace backend only (3.11): exception / branch bookkeeping
                 "exc_pending", "handled", "jump_off", "propagating", "last_exc_id", "last_exc_ref")

    def __init__(self, fr: int, info: _Code) -> None:
        self.fr = fr
        self.info = info
        self.line: int | None = None
        self.next_line: int | None = None  # the line about to run, while the finished one is flushed
        self.dirty = False
        self.keys: dict[str, Any] = {}
        # Encoded IR values, except small ints, which are stored raw and wrapped
        # when a checkpoint is emitted. A new dict per loop-counter write was
        # discarded on the next write and showed up in tracing time.
        self.vals: dict[str, Any] = {}
        self.bind: dict | None = None  # int locals snapshotted at LINE-enter for hinted flush
        self.pend = None  # (container, i0, i1) resolved at LINE-enter for a swap-shape line (fast flush)
        self.receiver: str | None = None
        self.exc_pending: Any = None
        self.handled = False
        self.jump_off: int | None = None
        self.propagating: Any = None
        self.last_exc_id: int | None = None
        self.last_exc_ref: dict[str, Any] | None = None


_RECEIVER_CACHE: dict[int, str | None] = {}


def _instance_receiver_name(frame) -> str | None:
    """First parameter of a plain instance method, identified from the class body.

    The parameter may be called anything. ``staticmethod``, ``classmethod`` and
    ``__new__`` are not instance receivers. Cached per code object.
    """
    code = frame.f_code
    key = id(code)
    hit = _RECEIVER_CACHE.get(key, _MISSING)
    if hit is not _MISSING:
        return cast("str | None", hit)
    name = _detect_instance_receiver(frame)
    if len(_RECEIVER_CACHE) >= 2048:
        _RECEIVER_CACHE.clear()
    _RECEIVER_CACHE[key] = name
    return name


def _detect_instance_receiver(frame) -> str | None:
    code = frame.f_code
    if code.co_argcount < 1 or code.co_name == "__new__":
        return None
    qual = getattr(code, "co_qualname", "") or ""
    # A method's qualname is ``Owner.method`` or ``fn.<locals>.Owner.method``.
    # A free function has no dot. ``<lambda>`` and comprehensions are not methods.
    if "." not in qual or code.co_name.startswith("<"):
        return None
    slot = code.co_varnames[0]
    try:
        inst = frame.f_locals.get(slot, _MISSING)
    except Exception:  # noqa: BLE001 - locals proxy must never break a trace
        return None
    if inst is _MISSING:
        return None
    try:
        mro = type(inst).__mro__
    except Exception:  # noqa: BLE001
        return None
    for cls in mro:
        try:
            raw = cls.__dict__.get(code.co_name)
        except Exception:  # noqa: BLE001
            return None
        if raw is None:
            continue
        if isinstance(raw, (staticmethod, classmethod)):
            return None
        func = getattr(raw, "__func__", raw)
        if getattr(func, "__code__", None) is code:
            return slot
        return None
    return None


_LOAD_PREFIXES = ("LOAD_FAST", "LOAD_DEREF", "LOAD_GLOBAL", "LOAD_NAME", "LOAD_CLASSDEREF")
_MUT_OPS = {"STORE_SUBSCR", "DELETE_SUBSCR", "STORE_SLICE", "DELETE_SLICE"}
_POP_JUMPS = ("POP_JUMP_IF_", "POP_JUMP_FORWARD_IF_", "POP_JUMP_BACKWARD_IF_")
# instructions that can run arbitrary (C or Python) code that may mutate containers
_CALL_PREFIXES = ("CALL", "PRECALL", "BEFORE_WITH", "SEND", "YIELD_VALUE")


def _exception_layout(code) -> tuple[dict[int, int], frozenset[int]]:
    """User-visible handler entry -> its source line (the ``except``/``finally``
    line), and the offsets that belong to compiler-generated cleanup blocks
    (exception-table entries with ``lasti`` set, and the RERAISE that ends them).
    Cleanup blocks only carry an exception that was already recorded onward, so
    their EXCEPTION_HANDLED/RERAISE events are not program events."""
    handler_line: dict[int, int] = {}
    cleanup: set[int] = set()
    try:
        entries = dis.Bytecode(code).exception_entries  # type: ignore[attr-defined]  # 3.11+, not in typeshed
        ins = list(dis.get_instructions(code))
    except Exception:  # noqa: BLE001
        return handler_line, frozenset()
    at = {x.offset: k for k, x in enumerate(ins)}
    for e in entries:
        k = at.get(e.target)
        if k is None:
            continue
        if e.lasti:
            cleanup.add(e.target)
            for x in ins[k:]:
                if x.opname == "RERAISE":
                    cleanup.add(x.offset)
                    break
        else:
            for x in ins[k:]:
                ln = x.positions.lineno if x.positions is not None else None
                if ln is not None:
                    handler_line[e.target] = ln
                    break
    # a handler entry is never cleanup, even if a cleanup entry shares its target
    return handler_line, frozenset(cleanup - set(handler_line))


def _analyse(code) -> tuple[dict[int, _Line], dict[int, int], dict[int, Any], dict[int, int], set[int]]:
    lines: dict[int, _Line] = {}
    jumps: dict[int, int] = {}
    jump_if: dict[int, Any] = {}
    off_line: dict[int, int] = {}
    for_iters: set[int] = set()
    fast = set(code.co_varnames) | set(code.co_cellvars) | set(code.co_freevars)
    cur = None
    for ins in dis.get_instructions(code):
        ln = ins.positions.lineno if ins.positions is not None else None
        if ln is None:
            ln = cur
        if ln is None:
            continue
        cur = ln
        off_line[ins.offset] = ln
        li = lines.get(ln)
        if li is None:
            li = lines[ln] = _Line()
        op = ins.opname
        av = ins.argval
        if op.startswith(_LOAD_PREFIXES) and op != "LOAD_FAST_AND_CLEAR":
            names = av if isinstance(av, tuple) else (av,)
            for nm in names:
                if isinstance(nm, str) and nm not in li.loads:
                    li.loads.append(nm)
        elif op.startswith(("STORE_FAST", "STORE_DEREF", "STORE_GLOBAL", "STORE_NAME",
                            "DELETE_FAST", "DELETE_DEREF", "DELETE_GLOBAL", "DELETE_NAME")):
            names = av if isinstance(av, tuple) else (av,)
            if op == "STORE_FAST_LOAD_FAST":
                names = (av[0],)
                if av[1] not in li.loads:
                    li.loads.append(av[1])
            for nm in names:
                if not isinstance(nm, str):
                    continue
                if "GLOBAL" in op or ("NAME" in op and nm not in fast):
                    scope = "global"
                elif "DEREF" in op:
                    scope = "nonlocal" if nm in code.co_freevars else "cell"
                else:
                    scope = "local"
                key = (scope, nm)
                if key not in li.stores:
                    li.stores.append(key)
        if op in ("STORE_ATTR", "DELETE_ATTR"):
            li.mut = True
        if op in _MUT_OPS:
            li.mut = True
            if op == "STORE_SUBSCR":
                li.n_subscr += 1
            else:
                li.other = True
        elif op == "BINARY_OP" and isinstance(ins.argrepr, str) and ins.argrepr.endswith("=") \
                and ins.argrepr not in ("==", "!=", "<=", ">="):
            li.mut = True
        if op.startswith("CALL") or op in ("BEFORE_WITH", "GET_ITER", "SEND", "YIELD_VALUE", "IMPORT_NAME",
                                           "STORE_ATTR", "DELETE_ATTR"):
            li.other = True
        if op.startswith(_CALL_PREFIXES):
            li.call = True
        if op.startswith(_POP_JUMPS) and isinstance(av, int):
            jumps[ins.offset] = av
            # 3.12+: POP_JUMP_IF_TRUE/FALSE; 3.11: POP_JUMP_{FORWARD,BACKWARD}_IF_TRUE/FALSE
            jump_if[ins.offset] = True if op.endswith("_IF_TRUE") else False if op.endswith("_IF_FALSE") else None
        elif op == "FOR_ITER":
            for_iters.add(ins.offset)
            li.range_for = True  # refined below if the iterator is not range()
    _iteration_targets(code, lines, off_line)
    _inplace_targets(code, lines, off_line)
    for li in lines.values():
        # Only omit induction variables of ``for x in range(...)`` (and
        # ``reversed(range(...))``) in structure mode. Other for-loops bind
        # observed values (list items, etc.).
        if li.range_for:
            li.range_for = (not li.mut) and ("range" in li.loads)
    return lines, jumps, jump_if, off_line, for_iters


_ATTR_OPS = frozenset({"LOAD_ATTR", "LOAD_METHOD", "LOAD_SUPER_ATTR", "STORE_ATTR", "DELETE_ATTR"})


def _inplace_targets(code, lines: dict, off_line: dict[int, int]) -> None:
    """Fill ``_Line.inplace`` for lines such as ``total += seen[i]``.

    Only ``total`` can change there, so the other containers the line reads need no comparison
    (comparing a long list on every turn of a loop is what made such loops take minutes). A line
    that also calls, reads or stores an attribute (a property may write), stores a slot, or stores
    a target twice keeps the full diff; so does one that reads anything but a built-in container
    (see ``_register_read_only``).
    """
    targets: dict[int, list] = {}
    stored: dict[tuple[int | None, str], int] = {}
    unsure: set[int | None] = set()  # None: an instruction that belongs to no line
    pending = None  # line of an in-place operator whose result is not stored yet
    for ins in dis.get_instructions(code):
        ln = off_line.get(ins.offset)
        op = ins.opname
        if op in _MUT_OPS or op in _ATTR_OPS:
            unsure.add(ln)
        if op.startswith(("STORE_FAST", "STORE_DEREF", "STORE_GLOBAL", "STORE_NAME")):
            names = ins.argval if isinstance(ins.argval, tuple) else (ins.argval,)
            if op == "STORE_FAST_LOAD_FAST":
                names = names[:1]
            for nm in names:
                stored[ln, nm] = stored.get((ln, nm), 0) + 1
            if pending is not None:
                targets.setdefault(pending, []).append(names[0])
                pending = None
        elif pending is not None:  # the result goes somewhere else: a slot, an attribute
            unsure.add(pending)
            pending = None
        if op == "BINARY_OP" and ins.argrepr.endswith("=") and ins.argrepr not in ("==", "!=", "<=", ">="):
            pending = ln
    for ln, changed in targets.items():
        li = lines[ln]
        if ln not in unsure and not li.other and all(stored[ln, nm] == 1 for nm in changed):
            li.inplace = tuple(changed)


def _iteration_targets(code, lines: dict, off_line: dict[int, int]) -> None:
    """Note what each ``for`` header binds and which lines prove it bound an item."""
    ins = list(dis.get_instructions(code))
    for k, x in enumerate(ins):
        if x.opname != "FOR_ITER" or not isinstance(x.argval, int) or x.offset not in off_line:
            continue
        head = off_line[x.offset]
        names: set[str] = set()
        for y in ins[k + 1:]:
            if y.opname.startswith("STORE_FAST_LOAD_FAST"):
                names.add(y.argval[0])
            elif y.opname.startswith(("STORE_FAST", "STORE_DEREF", "STORE_GLOBAL", "STORE_NAME")):
                names.update(y.argval if isinstance(y.argval, tuple) else (y.argval,))
            elif not y.opname.startswith("UNPACK_"):
                break
        body = {off_line[y.offset] for y in ins[k + 1:] if y.offset < x.argval and y.offset in off_line} - {head}
        li = lines[head]
        li.iter_targets |= names
        li.iter_body |= body  # empty for a one-line loop: CPython reports no line per item


# ---------------------------------------------------------------- slot hints
# A "slot hint" lets the list diff check only the slots a statement can have
# written, instead of an O(n) identity scan. It is used ONLY when it is provably
# exact for that line: a single simple statement `c[idx] = ...` / `c[i], c[j] =
# ...` / `c[idx] op= ...` whose targets are subscripts of plain local names with
# index expressions built from local names, int constants and + - * // %; no
# call, no slice, no delete, no attribute store anywhere on the line (bytecode
# checked), and no target name used inside an index. At run time every index
# name must hold an exact int and the container must be an exact, registered
# list whose length did not change; otherwise the normal full diff runs.

def _index_fn(node):
    import ast

    if isinstance(node, ast.Constant) and type(node.value) is int:
        val = node.value
        return lambda fl: val
    if isinstance(node, ast.Name):
        nm = node.id

        def name(fl, nm=nm):
            v = fl.get(nm, _MISSING)
            if type(v) is not int:
                raise LookupError
            return v
        return name
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        f = _index_fn(node.operand)
        return None if f is None else (lambda fl: -f(fl))
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.FloorDiv, ast.Mod)):
        a, b = _index_fn(node.left), _index_fn(node.right)
        if a is None or b is None:
            return None
        op = node.op
        if isinstance(op, ast.Add):
            return lambda fl: a(fl) + b(fl)
        if isinstance(op, ast.Sub):
            return lambda fl: a(fl) - b(fl)
        if isinstance(op, ast.Mult):
            return lambda fl: a(fl) * b(fl)

        def div(fl, floor=isinstance(op, ast.FloorDiv)):
            d = b(fl)
            if d == 0:
                raise LookupError
            return a(fl) // d if floor else a(fl) % d
        return div
    return None


def _index_src(node):
    """Source of an index expression over the int snapshot ``b`` (a dict). Same node set as _index_fn."""
    import ast

    if isinstance(node, ast.Constant) and type(node.value) is int:
        return repr(node.value)
    if isinstance(node, ast.Name):
        return f"b[{node.id!r}]"
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        s = _index_src(node.operand)
        return None if s is None else f"(-{s})"
    if isinstance(node, ast.BinOp):
        sym = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.FloorDiv: "//", ast.Mod: "%"}.get(type(node.op))
        a, b = _index_src(node.left), _index_src(node.right)
        if sym is None or a is None or b is None:
            return None
        return f"({a} {sym} {b})"
    return None


def _fast_index(node):
    src = _index_src(node)
    if src is None:
        return None
    return eval("lambda b: " + src, {"__builtins__": {}})  # noqa: S307 - own AST, ints/names/+-*//% only


def _slot_hints(tree_index: dict, code, lines: dict) -> None:
    import ast

    for ln, li in lines.items():
        if not li.mut or li.other or li.n_subscr == 0:
            continue
        stmt = tree_index.get(ln)
        if stmt is None:
            continue
        if isinstance(stmt, ast.Assign):
            targets = []
            for t in stmt.targets:
                targets.extend(t.elts if isinstance(t, ast.Tuple) else [t])
        elif isinstance(stmt, ast.AugAssign):
            targets = [stmt.target]
        else:
            continue
        if any(isinstance(n, (ast.Call, ast.Await, ast.Yield, ast.YieldFrom, ast.NamedExpr, ast.Lambda,
                              ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp, ast.Starred))
               for n in ast.walk(stmt)):
            continue
        hint = []
        names_stored = set()
        ok = True
        for t in targets:
            if isinstance(t, ast.Name):
                names_stored.add(t.id)
                continue
            if not (isinstance(t, ast.Subscript) and isinstance(t.value, ast.Name)
                    and not isinstance(t.slice, ast.Slice)):
                ok = False
                break
            f = _index_fn(t.slice)
            if f is None:
                ok = False
                break
            used = {n.id for n in ast.walk(t.slice) if isinstance(n, ast.Name)}
            hint.append((t.value.id, f, used, _fast_index(t.slice)))
        if not ok or len(hint) != li.n_subscr:
            continue
        if any(used & names_stored for _, _, used, _ in hint):
            continue
        if any(c in names_stored for c, _, _, _ in hint):
            continue  # `a[0], a = ...` rebinds the container itself
        order = {nm: q for q, nm in enumerate(li.loads)}
        # pre-sorted like the full diff walks: containers in load order (stable)
        hint.sort(key=lambda h: order.get(h[0], 1 << 30))
        li.hint = [(c, f) for c, f, _, _ in hint]
        # `x[i] += v` on a container slot mutates the element in place: only scalars are hintable
        li.aug = isinstance(stmt, ast.AugAssign)
        names = {c for c, _ in li.hint}
        li.pair = len(li.hint) == 2 and len(names) == 1 and not li.aug
        if li.pair and hint[0][3] is not None and hint[1][3] is not None:
            li.fast = (hint[0][0], hint[0][3], hint[1][3])
        li.xl = tuple(nm for nm in li.loads if nm not in names)


_STMT_CACHE: dict[str, dict] = {}
# id(code) -> (weakref(code), fid, analysis tuple); validated by identity on use
_ANALYSIS: dict[int, tuple] = {}
# path -> ((path, mtime_ns, size), sha256, text)
_SOURCES: dict[str, tuple] = {}


def _cached_statement_index(text: str) -> dict:
    idx = _STMT_CACHE.get(text)
    if idx is None:
        if len(_STMT_CACHE) >= 32:
            _STMT_CACHE.pop(next(iter(_STMT_CACHE)))
        idx = _STMT_CACHE[text] = _statement_index(text)
    return idx


def _statement_index(text: str) -> dict:
    """line -> the single simple statement that starts and ends on it."""
    import ast

    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError):
        return {}
    out: dict = {}
    dup: set = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.stmt):
            ln = node.lineno
            if ln in out:
                dup.add(ln)
            out[ln] = node
            if getattr(node, "end_lineno", ln) != ln:
                dup.add(ln)
    for ln in dup:
        out.pop(ln, None)
    return out


def _ipath(i: int) -> list:
    return [i]


class _OV:
    """f_locals overlay: hinted index exprs read snapshotted ints from ``o``."""
    __slots__ = ("b", "o")
    b: Any  # the frame's locals
    o: Any  # the snapshotted ints

    def get(self, k, default=None):
        o = self.o
        if k in o:
            return o[k]
        return self.b.get(k, default)


_EXC_ARGS = vars(BaseException)["args"].__get__  # C-level descriptor: never dispatches to user code


class MonitoringBackend:
    """One tracing session on one thread. Not re-entrant; see ``algoverse.tracing.api``."""

    TOOL_NAME = "algoverse"
    LIMIT_STRIDE = 512
    BACKEND_NAME = "sys.monitoring"
    capabilities = ["frames", "lines", "branches", "var.set", "obj.mut:reconstructed", "exceptions", "loc:statement"]

    def __init__(self, log, *, detail: str = "lines", max_depth: int = 3, max_items: int = 1000,
                 str_len: int = 200, max_events: int = 2_000_000, checkpoint_every: int = 4096,
                 max_bytes: int | None = None) -> None:
        self.log = log
        self.ev = log.events
        self.t0 = log.t0
        self.lines_detail = detail != "structure"
        # mutable cell read by the LINE/BRANCH callbacks: limits may degrade it to False
        self.lines_on = [self.lines_detail]
        self.degraded = False
        self.max_depth = max_depth
        self.max_items = max_items
        self.str_len = str_len
        self.max_events = max_events
        self.checkpoint_every = checkpoint_every
        self.next_checkpoint_at = checkpoint_every
        # limits are checked every LIMIT_STRIDE events (and at every checkpoint)
        self.max_bytes = max_bytes
        self.bytes_est = 0
        self.measured_upto = 0
        self.next_checkpoint = min(checkpoint_every, self.LIMIT_STRIDE)
        self.tool: int | None = None
        self.owner = _get_ident()
        self.codes: dict[Any, _Code] = {}
        self.back_edges: dict = {}
        self.frames: dict[int, _Frame] = {}
        self.reg: dict[int, list] = {}
        # user objects: id -> [oid, weakref, names, values, has_children]
        self.oreg: dict[int, list] = {}
        self.next_oid = 1
        self.unread: set[str] = set()  # types already reported as not recorded
        self.defaults = False  # a defaultdict has been seen
        self.finalizers = False  # the source defines __del__, so object lifetime shows
        self.released_unseen = False  # said once: a finaliser ran while recording paused
        self.headroom = 0  # how far the recursion limit was raised for the recorder
        self.raised_to = 0  # the limit that made; any other value is one the program set
        self.made_limits: set[int] = set()  # every limit the recorder has set, for a program that puts one back
        self.chosen_limit: int | None = None  # the program's own limit under a later raise
        # Stack entries under the program's frames that exist only because of tracing;
        # None means the first frame entered is a script's module.
        self.overhead: int | None = 1
        # id(dict) -> (dict, type name) of scalar subclass instances recorded by value
        self.scalar_states: dict[int, tuple] = {}
        self.next_fr = 1
        self.files: dict[str, int] = {}
        self.src_text: dict[int, str] = {}
        self.src_rows: dict[int, list[str]] = {}
        self.stmt_index: dict[int, dict] = {}
        self.hint_hits = 0
        self._ov = _OV()
        self.failed = False
        self.active = False
        self.foreign_lane_seen = False
        self.stopped_for_limit = False
        self.error: BaseException | None = None
        # Another thread asks for recording to stop; the traced thread does it (request_stop).
        self._stop_request: tuple[str, str] | None = None
        self.native_limit: int | None = None  # the recursion limit given back when recording stopped early

    # ------------------------------------------------------------------ events
    def _add(self, d: dict) -> None:
        d["seq"] = len(self.ev)
        self.ev.append(d)

    def _emit(self, k: str, p: str, **f: Any) -> None:
        ev = {"seq": len(self.ev), "k": k, "t": _now() - self.t0, "p": p}
        ev.update(f)
        self.ev.append(ev)
        self.log._remember(ev)

    # ------------------------------------------------------------------ values
    def enc(self, v: Any, depth: int = 0) -> dict:
        t = type(v)
        if t is int:
            if -_MAX_SAFE <= v <= _MAX_SAFE:
                return {"t": "int", "v": v}
            try:
                return {"t": "int", "s": str(v)}
            except ValueError:  # > sys.get_int_max_str_digits()
                return {"t": "opaque", "type": "int"}
        if v is None:
            return {"t": "none"}
        if t is bool:
            return {"t": "bool", "v": v}
        if t is str:
            n = len(v)
            if n > self.str_len:
                return {"t": "str", "v": v[: self.str_len], "len": n, "trunc": True}
            return {"t": "str", "v": v, "len": n}
        if t is float:
            if v != v:
                return {"t": "float", "s": "nan"}
            if v in (float("inf"), float("-inf")):
                return {"t": "float", "s": "inf" if v > 0 else "-inf"}
            return {"t": "float", "v": v}
        if t is list or id(t) in _MAPS or t is set or t is tuple or t is frozenset or t is _deque:
            if depth > self.max_depth:
                return {"t": "opaque", "type": t.__name__}
            return {"t": "ref", "oid": self.register(v, depth)}
        if id(t) in _BUFFERS or (_is_named_tuple(t) and all(type(x) in _PLAIN for x in tuple.__iter__(v))):
            return {"t": "ref", "oid": self.register(v, depth)}
        if t is bytes:
            n = len(v)
            cut = v[: self.str_len]
            out = {"t": "bytes", "b64": base64.b64encode(cut).decode("ascii"), "len": n}
            if n > len(cut):
                out["trunc"] = True
            return out
        base = _scalar_base(t, v)
        if base is not None:
            try:
                state = _OBJ_GETATTR(v, "__dict__")  # the dict only: the value's lifetime is unchanged
                self.scalar_states[id(state)] = (state, _type_name(t))
            except AttributeError:
                pass
            return self.enc(base, depth)
        if depth <= self.max_depth and _object_capturable(t):
            oid = self.register_obj(v, depth)
            if oid is not None:
                return {"t": "ref", "oid": oid}
        if _unreadable(t):
            name = _type_name(t)
            if name not in self.unread:
                self.unread.add(name)
                self._emit("gap", "observed", reason="unsupported", scope="values",
                           detail=f"a value of type {name} is not recorded")
        return {"t": "opaque", "type": _type_name(t)}

    def _snap_items(self, kind: str, seq, depth: int, total: int) -> dict:
        items = [self.enc(x, depth + 1) for x in seq[: self.max_items]] if kind in ("list", "tuple") \
            else [self.enc(x, depth + 1) for x in list(seq)[: self.max_items]]
        s = {"kind": kind, "items": items, "len": total}
        if total > len(items):
            s["trunc"] = True
        return s

    def _snapshot(self, obj, base, depth: int) -> dict:
        t = type(obj)
        if t is list or t is tuple or t is _deque or id(t) in _BUFFERS:
            return self._snap_items("tuple" if t is tuple else "list", base, depth, len(base))
        if t is not dict and id(t) not in _MAPS and t is not set and t is not frozenset:
            return self._snap_items("tuple", tuple(tuple.__iter__(base)), depth, len(tuple(tuple.__iter__(base))))
        if id(t) in _MAPS:
            keys, vals = base
            n = min(len(keys), self.max_items)
            s = {"kind": "dict", "entries": [[self.enc(keys[i], depth + 1), self.enc(vals[i], depth + 1)]
                                             for i in range(n)], "len": len(keys)}
            if len(keys) > n:
                s["trunc"] = True
            return s
        s = self._snap_items(t.__name__, base, depth, len(base))
        s["unordered"] = True
        return s

    @staticmethod
    def _baseline(obj):
        t = type(obj)
        if t is list:
            return obj.copy()
        if t is _deque or id(t) in _BUFFERS:
            return list(obj)
        if id(t) in _MAPS:
            return (list(obj.keys()), list(obj.values()))
        if t is set:
            return list(obj)
        return obj  # tuple / frozenset: immutable

    @staticmethod
    def _has_children(base, t) -> bool:
        seq = base[1] if id(t) in _MAPS else base
        for x in seq:
            if type(x) not in _PLAIN:
                return True
        return False

    def register(self, obj, depth: int = 0) -> int:
        e = self.reg.get(id(obj))
        if e is not None and e[1] is obj:
            return e[0]
        oid = self.next_oid
        self.next_oid += 1
        t = type(obj)
        if t is _defaultdict:
            self.defaults = True
        base = self._baseline(obj)
        entry = [oid, obj, base, False]
        self.reg[id(obj)] = entry
        snap = self._snapshot(obj, base, depth)  # may register children first
        entry[3] = self._has_children(base, t)
        self._emit("obj.new", "observed", oid=oid, gen=1, type=_typeref(t), snap=snap)
        return oid

    def register_obj(self, obj, depth: int = 0):
        e = self.oreg.get(id(obj))
        if e is not None and e[1]() is obj:
            return e[0]
        attrs = _obj_attrs(obj)
        if attrs is None:
            return None
        ref: Callable[[], Any]
        try:
            ref = _weakref.ref(obj)
        except TypeError:
            ref = (lambda held: lambda: held)(obj)  # slots without ``__weakref__``
        oid = self.next_oid
        self.next_oid += 1
        ks, vs = attrs
        entry = [oid, ref, ks, vs, False]
        self.oreg[id(obj)] = entry
        snap = self._obj_snap(ks, vs, depth)
        entry[4] = self._has_children(vs, list)
        self._emit("obj.new", "observed", oid=oid, gen=1, type=_obj_typeref(type(obj)), snap=snap)
        return oid

    def _obj_snap(self, ks, vs, depth: int) -> dict:
        n = min(len(ks), self.max_items)
        s = {"kind": "object", "attrs": {ks[i]: self.enc(vs[i], depth + 1) for i in range(n)}, "len": len(ks)}
        if len(ks) > n:
            s["trunc"] = True
        return s

    def _diff_obj(self, entry, fr, loc, seen: set) -> None:
        children = self._diff_obj_one(entry, fr, loc, seen)
        if children is not None:
            self._diff_children(children, fr, loc, seen)

    def _diff_obj_one(self, entry, fr, loc, seen: set):
        """Diff one object; return the children still to visit, if any."""
        obj = entry[1]()
        if obj is None or id(obj) in seen:
            return
        seen.add(id(obj))
        attrs = _obj_attrs(obj)
        if attrs is None:
            return
        nk, nv = attrs
        ok, ov = entry[2], entry[3]
        if not (len(ok) == len(nk) and all(map(_is, ok, nk)) and all(map(_is, ov, nv))):
            enc = self.enc
            oid = entry[0]
            old = dict(zip(ok, ov))
            for k, v in zip(nk, nv):
                prev = old.pop(k, _MISSING)
                if prev is _MISSING:
                    self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="attr.set",
                               path=[{"t": "str", "v": k}], v=enc(v, 1))
                elif prev is not v:
                    self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="attr.set",
                               path=[{"t": "str", "v": k}], v=enc(v, 1), old=enc(prev, 1))
            for k, prev in old.items():
                self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="attr.del",
                           path=[{"t": "str", "v": k}], old=enc(prev, 1))
            entry[2], entry[3] = nk, nv
            entry[4] = self._has_children(nv, list)
        return entry[3] if entry[4] else None

    def _diff_children(self, seq, fr, loc, seen: set) -> None:
        """Visit linked values depth first, however long the chain: no recursion."""
        reg = self.reg
        oreg = self.oreg
        stack = [iter(seq)]
        while stack:
            x = next(stack[-1], _MISSING)
            if x is _MISSING:
                stack.pop()
                continue
            tx = type(x)
            if tx in _PLAIN:
                continue
            children = None
            if tx is list or id(tx) in _MAPS or tx is set or tx is _deque or id(tx) in _BUFFERS or tx is tuple or tx is frozenset:
                ce = reg.get(id(x))
                if ce is not None and ce[1] is x:
                    if id(x) not in seen:
                        children = self._diff_tree_one(ce, fr, loc, seen)  # any depth, cycles stopped by `seen`
                else:
                    self.register(x, 1)  # new child container: first sighting
            else:
                oe = oreg.get(id(x))
                if oe is not None and oe[1]() is x:
                    children = self._diff_obj_one(oe, fr, loc, seen)
                elif _object_capturable(tx):
                    self.register_obj(x, 1)
            if children is not None:
                stack.append(iter(children))

    # ------------------------------------------------------------------ diffing
    def _record_swap(self, entry, fr, loc, i0, i1, n0, n1, o0, o1) -> None:
        """Emit one obj.mut op:\"swap\" for a true two-slot exchange (i0 != i1,
        each slot now holds the object the other slot used to hold). Compact
        small ints; equivalent to two op:\"set\" events for replay."""
        if i0 > i1:
            i0, i1, n0, n1, o0, o1 = i1, i0, n1, n0, o1, o0
        oid = entry[0]
        if (type(n0) is int and type(n1) is int and type(o0) is int and type(o1) is int
                and -_MAX_SAFE <= n0 <= _MAX_SAFE and -_MAX_SAFE <= n1 <= _MAX_SAFE
                and -_MAX_SAFE <= o0 <= _MAX_SAFE and -_MAX_SAFE <= o1 <= _MAX_SAFE):
            ev = self.ev
            ev.append((4, len(ev), _now() - self.t0, fr, loc["f"], loc["l"], oid, i0, i1, n0, n1, o0, o1))
        else:
            self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="swap",
                       path=[i0, i1], v=self.enc(n0, 1), old=self.enc(o0, 1))
        old = entry[2]
        old[i0] = n0
        old[i1] = n1
        tn0, tn1 = type(n0), type(n1)
        if (tn0 is list or id(tn0) in _MAPS or tn0 is set or tn0 is _deque or id(tn0) in _BUFFERS
                or tn1 is list or id(tn1) in _MAPS or tn1 is set or tn1 is _deque or id(tn1) in _BUFFERS):
            entry[3] = True

    def _diff(self, entry, fr: int, loc: dict) -> bool:
        obj = entry[1]
        old = entry[2]
        t = type(obj)
        if id(t) in _BUFFERS:
            # Elements are read as new objects each time, so compare values and
            # keep the old object where the value is the same (nan included).
            new = list(obj)
            kept = [o if o == n or (o != o and n != n) else n for o, n in zip(old, new)] + new[len(old):]
            if len(kept) == len(old) and all(map(_is, kept, old)):
                return False
            entry[2] = kept
            self._list_ops(entry[0], old, kept, fr, loc)
        elif t is list or t is _deque:
            if len(old) == len(obj):
                # one C-level identity pass; slot writes patch the private baseline in place
                same = list(map(_is, old, obj))
                if False not in same:
                    return False
                changed = []
                i = same.index(False)
                while True:
                    changed.append(i)
                    try:
                        i = same.index(False, i + 1)
                    except ValueError:
                        break
                if len(changed) <= 2 or self._perm(old, list(obj)) is None:
                    oid = entry[0]
                    emit = self._emit
                    enc = self.enc
                    if (len(changed) == 2
                            and obj[changed[0]] is old[changed[1]]
                            and obj[changed[1]] is old[changed[0]]
                            and obj[changed[0]] is not old[changed[0]]):
                        i, j = changed[0], changed[1]
                        self._record_swap(entry, fr, loc, i, j, obj[i], obj[j], old[i], old[j])
                        return True
                    for i in changed:
                        nv = obj[i]
                        emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="set", path=_ipath(i),
                             v=enc(nv, 1), old=enc(old[i], 1))
                        old[i] = nv
                        tn = type(nv)
                        if tn is list or id(tn) in _MAPS or tn is set or tn is _deque or id(tn) in _BUFFERS:
                            entry[3] = True  # a container now lives in a slot: diff it as a child
                    return True
            new = list(obj)
            entry[2] = new
            self._list_ops(entry[0], old, new, fr, loc)
        elif id(t) in _MAPS:
            ok, ov = old
            nk, nv = list(obj.keys()), list(obj.values())
            if len(ok) == len(nk) and all(map(_is, ok, nk)) and all(map(_is, ov, nv)):
                return False
            entry[2] = (nk, nv)
            self._dict_ops(entry[0], ok, ov, nk, nv, fr, loc)
        elif t is set:
            new = list(obj)
            oi = {id(x) for x in old}
            if len(old) == len(new) and all(id(x) in oi for x in new):
                return False
            entry[2] = new
            ni = {id(x) for x in new}
            oid = entry[0]
            for x in old:
                if id(x) not in ni:
                    self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="delete",
                               old=self.enc(x, 1))
            for x in new:
                if id(x) not in oi:
                    self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="insert",
                               v=self.enc(x, 1))
        else:
            return False
        entry[3] = self._has_children(entry[2], t)
        return True

    def _list_ops(self, oid: int, a: list, b: list, fr: int, loc: dict) -> None:
        emit = self._emit
        enc = self.enc
        la, lb = len(a), len(b)
        if la == lb:
            # C-level scan for changed slots (no per-element Python loop)
            same = list(map(_is, a, b))
            changed = []
            i = same.index(False) if False in same else -1
            while i >= 0:
                changed.append(i)
                try:
                    i = same.index(False, i + 1)
                except ValueError:
                    break
            if len(changed) > 2:
                perm = self._perm(a, b)
                if perm is not None:
                    emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="reorder", perm=perm)
                    return
            if (len(changed) == 2
                    and b[changed[0]] is a[changed[1]]
                    and b[changed[1]] is a[changed[0]]
                    and b[changed[0]] is not a[changed[0]]):
                # _list_ops has no live entry; emit a dict swap and leave `a` to the caller
                i, j = changed[0], changed[1]
                if i > j:
                    i, j = j, i
                emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="swap",
                     path=[i, j], v=enc(b[i], 1), old=enc(a[i], 1))
                return
            for i in changed:
                emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="set", path=_ipath(i),
                     v=enc(b[i], 1), old=enc(a[i], 1))
            return
        p = 0
        m = min(la, lb)
        while p < m and a[p] is b[p]:
            p += 1
        s = 0
        while s < m - p and a[la - 1 - s] is b[lb - 1 - s]:
            s += 1
        removed = a[p: la - s]
        added = b[p: lb - s]
        if not added:
            if p + len(removed) == la:  # removed from the end
                for k in range(len(removed) - 1, -1, -1):
                    emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="pop",
                         path=_ipath(p + k), old=enc(removed[k], 1))
            else:
                for x in removed:
                    emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="delete",
                         path=_ipath(p), old=enc(x, 1))
        elif not removed:
            op = "append" if p == la else "insert"
            for k, x in enumerate(added):
                emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op=op, path=_ipath(p + k),
                     v=enc(x, 1))
        else:
            emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="replace",
                 snap=self._snapshot(b, b, 0))

    @staticmethod
    def _perm(a: list, b: list):
        pos: dict[int, list[int]] = {}
        for i, x in enumerate(a):
            pos.setdefault(id(x), []).append(i)
        perm = []
        for x in b:
            q = pos.get(id(x))
            if not q:
                return None
            perm.append(q.pop(0))
        return perm

    def _dict_ops(self, oid, ok, ov, nk, nv, fr, loc) -> None:
        enc = self.enc
        old = {id(k): (k, ov[i]) for i, k in enumerate(ok)}
        new_ids = set()
        for i, k in enumerate(nk):
            new_ids.add(id(k))
            prev = old.get(id(k))
            if prev is None:
                self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="set",
                           path=[enc(k, 1)], v=enc(nv[i], 1))
            elif prev[1] is not nv[i]:
                self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="set",
                           path=[enc(k, 1)], v=enc(nv[i], 1), old=enc(prev[1], 1))
        for kid, (k, v) in old.items():
            if kid not in new_ids:
                self._emit("obj.mut", "reconstructed", lane=0, fr=fr, loc=loc, oid=oid, op="delete",
                           path=[enc(k, 1)], old=enc(v, 1))

    def _diff_tree(self, entry, fr, loc, seen: set) -> None:
        children = self._diff_tree_one(entry, fr, loc, seen)
        if children is not None:
            self._diff_children(children, fr, loc, seen)

    def _diff_tree_one(self, entry, fr, loc, seen: set):
        """Diff one container; return the children still to visit, if any."""
        if id(entry[1]) in seen:
            return None
        seen.add(id(entry[1]))
        self._diff(entry, fr, loc)
        if not entry[3]:
            return None
        base = entry[2]
        return base[1] if id(type(entry[1])) in _MAPS else base

    # ------------------------------------------------------------------ frames
    def _code_info(self, code) -> _Code:
        info = _Code()
        info.code = code
        fn = code.co_filename
        fid = self.files.get(fn)
        if fid is None:
            fid = len(self.files) + 1
            self.files[fn] = fid
            self._emit_source(fid, fn)
        info.fid = fid
        cached = _ANALYSIS.get(id(code))
        if cached is not None and cached[0]() is code and cached[1] == fid:
            # pure per-code analysis, reused across sessions (same code object, same fid)
            (info.lines, info.jumps, info.jump_if, info.off_line, info.for_iters, info.argnames,
             info.handler_line, info.cleanup, info.silent) = cached[2]
            info.name = code.co_name
            info.qualname = getattr(code, "co_qualname", code.co_name)
            info.firstline = code.co_firstlineno
            info.fast = None
            self.codes[code] = info
            self._arm(code)
            return info
        info.lines, info.jumps, info.jump_if, info.off_line, info.for_iters = _analyse(code)
        try:
            # parse the file only if some line can carry a hint; the index is
            # pure (source text -> statements), so it is shared across sessions
            if any(li.mut and not li.other and li.n_subscr for li in info.lines.values()):
                idx = self.stmt_index.get(fid)
                if idx is None:
                    idx = self.stmt_index[fid] = _cached_statement_index(self.src_text.get(fid) or "")
                _slot_hints(idx, code, info.lines)
        except Exception:  # noqa: BLE001, S110 - hints are an optimisation only
            pass
        nargs = code.co_argcount + code.co_kwonlyargcount
        flags = code.co_flags
        if flags & 0x04:
            nargs += 1
        if flags & 0x08:
            nargs += 1
        info.argnames = code.co_varnames[:nargs]
        info.name = code.co_name
        info.qualname = getattr(code, "co_qualname", code.co_name)
        info.firstline = code.co_firstlineno
        info.fast = None
        info.handler_line, info.cleanup = _exception_layout(code)
        # lines that store nothing, mutate nothing and call nothing: in structure
        # mode their LINE event carries no information (the previous line is
        # flushed at the next informative line instead), so it is disabled.
        info.silent = frozenset(ln for ln, li in info.lines.items()
                                if not li.stores and not li.mut and not li.call and li.hint is None)
        try:
            if len(_ANALYSIS) >= 1024:
                _ANALYSIS.pop(next(iter(_ANALYSIS)))
            _ANALYSIS[id(code)] = (_weakref.ref(code), fid, (
                info.lines, info.jumps, info.jump_if, info.off_line, info.for_iters, info.argnames,
                info.handler_line, info.cleanup, info.silent))
        except TypeError:  # not weak-referenceable: no cache
            pass
        self.codes[code] = info
        self._arm(code)
        return info

    def _arm(self, code) -> None:
        """Enable this backend's per-code events (sys.monitoring local events)."""
        ev = (_mon.events.LINE | _mon.events.PY_RETURN | _mon.events.PY_YIELD | _mon.events.PY_RESUME
              | _mon.events.CALL)
        if self.lines_on[0]:
            ev |= self._branch_events
        ev |= self._back_edge_events(code)
        _mon.set_local_events(self.tool, code, ev)

    def _back_edge_events(self, code) -> int:
        """LINE does not fire again when a jump returns to the same line, so a
        loop written on one line needs its backward jumps watched."""
        edges = {}
        rows = self._source_rows(code.co_filename)
        for ins in dis.get_instructions(code):
            line = ins.positions.lineno if ins.positions else None
            if "JUMP_BACKWARD" in ins.opname and line and line <= len(rows) and python_one_line_loop(rows[line - 1]):
                edges[ins.offset] = line
        if not edges:
            return 0
        self.back_edges[code] = edges
        return _mon.events.JUMP

    def _source_rows(self, path: str) -> list[str]:
        """The lines of a recorded file. Read by the recorder itself: ``linecache`` imports
        ``tokenize`` when first used, and would be given a program's module of that name."""
        fid = self.files.get(path, 0)
        rows = self.src_rows.get(fid)
        if rows is None:
            text = self.src_text.get(fid)
            if text is None:  # too large to copy into the recording, not too large to read
                try:
                    with open(path, "rb") as fh:
                        text = fh.read().decode("utf-8", errors="replace")
                except OSError:
                    text = ""
            rows = self.src_rows[fid] = _LINE_ENDS.split(text)
        return rows

    def _on_degrade(self) -> None:
        no_branch = (_mon.events.LINE | _mon.events.PY_RETURN | _mon.events.PY_YIELD | _mon.events.PY_RESUME
                     | _mon.events.CALL)
        for code in list(self.codes):
            try:
                _mon.set_local_events(self.tool, code, no_branch | (_mon.events.JUMP if code in self.back_edges else 0))
            except Exception:  # noqa: BLE001, S110 - branch events stay on: more detail, never less
                pass

    def _emit_source(self, fid: int, path: str) -> None:
        text = None
        sha = ""
        try:
            stt = os.stat(path)
            key = (path, stt.st_mtime_ns, stt.st_size)
            hit = _SOURCES.get(path)
            if hit is not None and hit[0] == key:
                sha, text = hit[1], hit[2]
            else:
                with open(path, "rb") as fh:
                    raw = fh.read(2_000_001)
                sha = hashlib.sha256(raw).hexdigest()
                if len(raw) <= 2_000_000:
                    text = raw.decode("utf-8", errors="replace")
                if len(_SOURCES) >= 64:
                    _SOURCES.pop(next(iter(_SOURCES)))
                _SOURCES[path] = (key, sha, text)
        except OSError:
            pass
        ev = {"fid": fid, "path": path, "sha256": sha, "lang": "python"}
        if text is not None:
            ev["text"] = text
            self.src_text[fid] = text
            if "__del__" in text:
                self.finalizers = True
        self._emit("source", "observed", **ev)

    def _enter(self, frame, info: _Code, attached: bool = False) -> _Frame:
        fr = self.next_fr
        self.next_fr += 1
        st = _Frame(fr, info)
        parent = None
        f = frame.f_back
        frames = self.frames
        hops = 0
        while f is not None and hops < 64:
            ps = frames.get(id(f))
            if ps is not None:
                parent = ps.fr
                # A call in the middle of a line (``for v in xs: f(v)``): the
                # caller's names must be current before the callee starts.
                li = ps.info.lines.get(ps.line) if ps.line is not None else None
                if li is not None and li.stores:
                    self._stores(ps, f, li, li.loc or {"f": ps.info.fid, "l": ps.line})
                break
            f = f.f_back
            hops += 1
        frames[id(frame)] = st
        args = []
        fl = frame.f_locals
        names = info.argnames if not attached else tuple(k for k in fl.keys() if isinstance(k, str))
        receiver = None if attached else _instance_receiver_name(frame)
        st.receiver = receiver
        for nm in names:
            v = fl.get(nm, _MISSING)
            if v is _MISSING:
                continue
            ev = self.enc(v)
            st.vals[nm] = ev
            st.keys[nm] = self._key(v)
            item: dict[str, Any] = {"name": nm, "v": ev}
            if receiver is not None and nm == receiver:
                item["receiver"] = True
            args.append(item)
        e = {"seq": 0, "k": "frame.enter", "t": _now() - self.t0, "p": "observed", "lane": 0, "fr": fr,
             "fn": _fn_ref(info),
             "args": args}
        if parent is not None:
            e["parent"] = parent
        if attached:
            e["x"] = {"py": {"attached": True}}
        self._add(e)
        return st

    @staticmethod
    def _key(v):
        t = type(v)
        if t in _SCALAR_TYPES:
            return (t, v)
        return (t, id(v))

    def _capture_bind(self, st: _Frame, frame, ln: int) -> None:
        """Snapshot integer loads on a hinted line at LINE-enter (before the
        line runs). The flush of that line may run later, after a disabled
        ``for x in range(...)`` line has already advanced the induction var;
        hinted index functions must still see the values from this line."""
        li = st.info.lines.get(ln)
        b = st.bind
        st.pend = None
        if li is None or li.hint is None:
            if b:
                b.clear()
            return
        fl = frame.f_locals
        if b is None:
            b = st.bind = {}
        else:
            b.clear()
        for nm in li.loads:
            v = fl.get(nm, _MISSING)
            if type(v) is int:
                b[nm] = v
        fast = li.fast
        if fast is not None:
            # swap-shape line: resolve container and both slots now, on the line-start ints (the flush
            # then needs neither f_locals nor the overlay). Any doubt -> pend stays None -> general path.
            try:
                c = fl.get(fast[0], _MISSING)
                if type(c) is list:
                    st.pend = (c, fast[1](b), fast[2](b))
                    reg = self.reg
                    for nm in li.xl:  # other loaded containers: first sightings register before the flush
                        o = fl.get(nm, _MISSING)
                        to = type(o)
                        if to is list or id(to) in _MAPS or to is set or to is _deque or id(to) in _BUFFERS:
                            e = reg.get(id(o))
                            if e is None or e[1] is not o:
                                self.register(o)
            except (LookupError, ArithmeticError):
                st.pend = None

    def _stores(self, st: _Frame, frame, li, loc: dict):
        """Record the names the current line binds that differ from what was
        recorded. Safe in the middle of a line: an unassigned name is unchanged."""
        fl = frame.f_locals
        g = frame.f_globals
        keys = st.keys
        # structure detail is "frames, objects, mutations" (api.md): induction
        # variables of ``for x in range(...)`` are not structure mutations.
        skip_range_for = li.range_for and not self.lines_detail
        # A ``for`` target is bound once per item, even to the value it already had.
        rebound = li.iter_targets if st.next_line in li.iter_body else ()
        for scope, nm in li.stores:
            v = g.get(nm, _MISSING) if scope == "global" else fl.get(nm, _MISSING)
            old = keys.get(nm, _MISSING)
            if type(v) is int and -_MAX_SAFE <= v <= _MAX_SAFE:
                # hot path: exact small int (loop counters)
                if old is not _MISSING and old[0] is int and old[1] == v and nm not in rebound:
                    continue
                keys[nm] = (int, v)
                st.vals[nm] = v
                if not skip_range_for:
                    evl = self.ev
                    evl.append((2, len(evl), _now() - self.t0, st.fr, loc["f"], loc["l"], scope, nm, v))
                continue
            if v is _MISSING:
                if old is not _MISSING:
                    del st.keys[nm]
                    st.vals.pop(nm, None)
                    e = {"seq": 0, "k": "var.del", "t": _now() - self.t0, "p": "reconstructed",
                         "lane": 0, "fr": st.fr, "loc": loc, "scope": scope, "name": nm}
                    self._add(e)
                continue
            k = self._key(v)
            # exact built-in scalars or ids only: no user __eq__ can run here
            if old is not _MISSING and old[0] is k[0] and (old[1] is k[1] or old[1] == k[1]) and nm not in rebound:
                continue
            st.keys[nm] = k
            ev = self.enc(v)
            st.vals[nm] = ev
            e = {"seq": 0, "k": "var.set", "t": _now() - self.t0, "p": "reconstructed", "lane": 0,
                 "fr": st.fr, "loc": loc, "scope": scope, "name": nm, "v": ev}
            self._add(e)
        return fl

    def _flush(self, st: _Frame, frame) -> None:
        self._flush_line(st, frame)
        if self.finalizers:
            self._release_dead()

    def _release_dead(self) -> None:
        """Let go of containers and objects the program no longer holds.

        The recorder's own reference would otherwise delay ``__del__`` to the end
        of the run and reorder the program's output.
        """
        while True:
            # Two references: the entry's and the one passed to getrefcount.
            containers = [k for k, e in self.reg.items() if sys.getrefcount(e[1]) <= 2]
            objects = [k for k, e in self.oreg.items() if e[1]() is None]
            if not containers and not objects:
                return
            held: list[Any] | None  # dropped below, to release the objects here
            held = [x for k in containers for x in (self.reg[k][2].values() if type(self.reg[k][2]) is dict
                                                    else self.reg[k][2])]
            held += [x for k in objects for x in self.oreg[k][3]]
            if not self.released_unseen and any(
                    "__del__" in _TYPE_DICT(c) for x in held for c in _TYPE_MRO(type(x))[:-1]):
                self.released_unseen = True
                self._emit("gap", "observed", reason="unsupported", scope="events",
                           detail="a __del__ method ran while the recorder released its object; "
                                  "its lines are not recorded")
            held = None
            for k in containers:
                del self.reg[k]
            for k in objects:
                del self.oreg[k]

    def _flush_line(self, st: _Frame, frame) -> None:
        if st.line is None:
            return
        li = st.info.lines.get(st.line)
        if li is None:
            return
        loc = li.loc
        if loc is None:
            loc = li.loc = {"f": st.info.fid, "l": st.line}
        fl = self._stores(st, frame, li, loc) if li.stores else None
        # Reading a missing key of a defaultdict adds it, so such a line is not read-only.
        if self.defaults and li.loads and not li.mut and not st.dirty:
            here, outer = frame.f_locals, frame.f_globals
            st.dirty = any(type(here.get(nm, outer.get(nm))) is _defaultdict for nm in li.loads)
        if li.hint is not None and not st.dirty:
            p = st.pend
            if p is not None:
                st.pend = None
                if self._pair_fast(p, st.fr, loc):
                    self.hint_hits += 1
                    return
            if fl is None:
                fl = frame.f_locals
            if st.bind:
                ov = self._ov
                ov.b, ov.o = fl, st.bind
                fl = ov
            if self._hinted(li, fl, st.fr, loc):
                self.hint_hits += 1
                return
        if li.mut or st.dirty:
            loads: Sequence[str] = li.loads
            if li.inplace is not None and not st.dirty and self._register_read_only(li, frame):
                loads = li.inplace
            st.dirty = False
            if fl is None:
                fl = frame.f_locals
            g = frame.f_globals
            reg = self.reg
            seen: set = set()
            for nm in loads:
                v = fl.get(nm, _MISSING)
                if v is _MISSING:
                    v = g.get(nm, _MISSING)
                tv = type(v)
                if tv in _PLAIN or v is _MISSING:
                    continue
                if tv is list or id(tv) in _MAPS or tv is set or tv is _deque or id(tv) in _BUFFERS or tv is tuple or tv is frozenset:
                    entry = reg.get(id(v))
                    if entry is None or entry[1] is not v:
                        if tv is not tuple and tv is not frozenset:
                            self.register(v)
                    else:
                        self._diff_tree(entry, st.fr, loc, seen)
                else:
                    oe = self.oreg.get(id(v))
                    if oe is not None and oe[1]() is v:
                        self._diff_obj(oe, st.fr, loc, seen)

    def _register_read_only(self, li, frame) -> bool:
        """First sightings of the containers an in-place line only reads. False when the line
        still needs the full diff: with a defaultdict about reading can insert, and behind
        anything that is not a built-in value, library code may change what it likes."""
        here, outer = frame.f_locals, frame.f_globals
        reg = self.reg
        for nm in li.loads:
            v = here.get(nm, _MISSING)
            if v is _MISSING:
                v = outer.get(nm, _MISSING)
            tv = type(v)
            if tv is list or id(tv) in _MAPS or tv is set or tv is _deque or id(tv) in _BUFFERS:
                e = reg.get(id(v))
                if (e is None or e[1] is not v) and nm not in li.inplace:
                    self.register(v)
            elif v is not _MISSING and tv not in _PLAIN and tv is not tuple and tv is not frozenset:
                return False
        return not self.defaults

    def _hinted(self, li, fl, fr: int, loc: dict) -> bool:
        """Exact slot diff for a hinted line; False -> caller runs the full diff."""
        reg = self.reg
        if li.pair and self._hinted_pair(li, fl, fr, loc):
            return True
        work = []
        for cname, fn in li.hint:
            c = fl.get(cname, _MISSING)
            if type(c) is not list:
                return False
            entry = reg.get(id(c))
            if entry is None or entry[1] is not c:
                return False
            old = entry[2]
            n = len(c)
            if len(old) != n:
                return False
            try:
                i = fn(fl)
            except (LookupError, ArithmeticError):
                return False
            if i < 0:
                i += n
            if not 0 <= i < n:
                return False
            if li.aug and type(c[i]) not in _SCALAR_TYPES:
                return False
            work.append((entry, i))
        # every other loaded container on the line is read-only here; first sightings still register
        for nm in li.loads:
            v = fl.get(nm, _MISSING)
            tv = type(v)
            if tv is list or id(tv) in _MAPS or tv is set or tv is _deque or id(tv) in _BUFFERS:
                e = reg.get(id(v))
                if e is None or e[1] is not v:
                    self.register(v)
        if len(work) > 1:
            # hints are pre-sorted by container; slots ascending within one container (stable sort)
            if len(work) == 2:
                (e0, i0), (e1, i1) = work
                if e0 is e1:
                    if i0 > i1:
                        work.reverse()
                    elif i0 == i1:
                        del work[1]
            else:
                pos: dict = {}
                for e, _ in work:
                    pos.setdefault(id(e), len(pos))
                uniq = {(pos[id(e)], i): (e, i) for e, i in work}
                work = [uniq[k] for k in sorted(uniq)]
        ev = self.ev
        t0 = self.t0
        enc = self.enc
        if len(work) == 2:
            (e0, i0), (e1, i1) = work
            if e0 is e1 and i0 != i1:
                obj, old = e0[1], e0[2]
                n0, o0, n1, o1 = obj[i0], old[i0], obj[i1], old[i1]
                if n0 is o1 and n1 is o0 and n0 is not o0:
                    self._record_swap(e0, fr, loc, i0, i1, n0, n1, o0, o1)
                    return True
        for entry, i in work:
            obj = entry[1]
            old = entry[2]
            nv = obj[i]
            ov = old[i]
            if nv is ov:
                continue
            tn = type(nv)
            # may register a new child first (its obj.new must precede this event)
            if tn is int and type(ov) is int and -_MAX_SAFE <= nv <= _MAX_SAFE and -_MAX_SAFE <= ov <= _MAX_SAFE:
                # compact GC-untracked form; expands to the identical obj.mut dict (ir.writer.expand)
                ev.append((3, len(ev), _now() - t0, fr, loc["f"], loc["l"], entry[0], i, nv, ov))
            else:
                v_enc = {"t": "int", "v": nv} if tn is int and -_MAX_SAFE <= nv <= _MAX_SAFE else enc(nv, 1)
                o_enc = {"t": "int", "v": ov} if type(ov) is int and -_MAX_SAFE <= ov <= _MAX_SAFE else enc(ov, 1)
                ev.append({"seq": len(ev), "k": "obj.mut", "t": _now() - t0, "p": "reconstructed", "lane": 0,
                           "fr": fr, "loc": loc, "oid": entry[0], "op": "set", "path": _ipath(i),
                           "v": v_enc, "old": o_enc})
            old[i] = nv
            if tn is list or id(tn) in _MAPS or tn is set or tn is _deque or id(tn) in _BUFFERS:
                entry[3] = True
        return True

    def _pair_fast(self, p, fr: int, loc: dict) -> bool:
        """Swap-shape flush with the container and slots resolved at LINE-enter (see _capture_bind).
        Emits exactly what _hinted_pair emits; False -> nothing changed, caller runs the general path."""
        c, i0, i1 = p
        entry = self.reg.get(id(c))
        if entry is None or entry[1] is not c:
            return False
        old = entry[2]
        n = len(c)
        if len(old) != n:
            return False
        if i0 < 0:
            i0 += n
        if i1 < 0:
            i1 += n
        if not (0 <= i0 < n and 0 <= i1 < n):
            return False
        n0 = c[i0]
        o0 = old[i0]
        n1 = c[i1]
        o1 = old[i1]
        if not (type(n0) is int and type(o0) is int and type(n1) is int and type(o1) is int
                and -_MAX_SAFE <= n0 <= _MAX_SAFE and -_MAX_SAFE <= o0 <= _MAX_SAFE
                and -_MAX_SAFE <= n1 <= _MAX_SAFE and -_MAX_SAFE <= o1 <= _MAX_SAFE):
            return False
        if i0 > i1:
            i0, i1, n0, o0, n1, o1 = i1, i0, n1, o1, n0, o0
        ev = self.ev
        t = _now() - self.t0
        f = loc["f"]
        ln = loc["l"]
        oid = entry[0]
        if i0 != i1 and n0 is o1 and n1 is o0 and n0 is not o0:
            ev.append((4, len(ev), t, fr, f, ln, oid, i0, i1, n0, n1, o0, o1))
            old[i0] = n0
            old[i1] = n1
        else:
            if n0 is not o0:
                ev.append((3, len(ev), t, fr, f, ln, oid, i0, n0, o0))
                old[i0] = n0
            if i1 != i0 and n1 is not o1:
                ev.append((3, len(ev), t, fr, f, ln, oid, i1, n1, o1))
                old[i1] = n1
        return True

    def _hinted_pair(self, li, fl, fr: int, loc: dict) -> bool:
        """Fast path of ``_hinted`` for the swap shape ``a[i], a[j] = a[j], a[i]`` /
        ``a[i] = a[j]`` with exact small ints in both slots. Emits exactly the
        events ``_hinted`` would (same order, same fields; the two events of one
        flush share one timestamp). False -> nothing was changed, use the general path."""
        (cname, f0), (_, f1) = li.hint
        c = fl.get(cname, _MISSING)
        if type(c) is not list:
            return False
        entry = self.reg.get(id(c))
        if entry is None or entry[1] is not c:
            return False
        old = entry[2]
        n = len(c)
        if len(old) != n:
            return False
        try:
            i0 = f0(fl)
            i1 = f1(fl)
        except (LookupError, ArithmeticError):
            return False
        if i0 < 0:
            i0 += n
        if i1 < 0:
            i1 += n
        if not (0 <= i0 < n and 0 <= i1 < n):
            return False
        n0 = c[i0]
        o0 = old[i0]
        n1 = c[i1]
        o1 = old[i1]
        if not (type(n0) is int and type(o0) is int and type(n1) is int and type(o1) is int
                and -_MAX_SAFE <= n0 <= _MAX_SAFE and -_MAX_SAFE <= o0 <= _MAX_SAFE
                and -_MAX_SAFE <= n1 <= _MAX_SAFE and -_MAX_SAFE <= o1 <= _MAX_SAFE):
            return False
        reg = self.reg
        for nm in li.xl:  # other containers on the line are read-only; first sightings still register
            v = fl.get(nm, _MISSING)
            tv = type(v)
            if tv is list or id(tv) in _MAPS or tv is set or tv is _deque or id(tv) in _BUFFERS:
                e = reg.get(id(v))
                if e is None or e[1] is not v:
                    self.register(v)
        if i0 > i1:
            i0, i1, n0, o0, n1, o1 = i1, i0, n1, o1, n0, o0
        ev = self.ev
        t = _now() - self.t0
        f = loc["f"]
        ln = loc["l"]
        oid = entry[0]
        if i0 != i1 and n0 is o1 and n1 is o0 and n0 is not o0:
            # True two-slot exchange (by identity): one additive obj.mut op:"swap"
            # instead of two op:"set". Replay/recognition are equivalent.
            ev.append((4, len(ev), t, fr, f, ln, oid, i0, i1, n0, n1, o0, o1))
            old[i0] = n0
            old[i1] = n1
        else:
            if n0 is not o0:
                ev.append((3, len(ev), t, fr, f, ln, oid, i0, n0, o0))
                old[i0] = n0
            if i1 != i0 and n1 is not o1:
                ev.append((3, len(ev), t, fr, f, ln, oid, i1, n1, o1))
                old[i1] = n1
        return True

    def _attach(self, frame, code) -> _Frame | None:
        info = self.codes.get(code)
        if info is None:
            if not is_user_file(code.co_filename):
                return None
            info = self._code_info(code)
        return self._enter(frame, info, attached=True)

    # ------------------------------------------------------------------ callbacks
    def _install(self) -> None:
        E = _mon.events
        self._branch_events = getattr(E, "BRANCH", 0) or (getattr(E, "BRANCH_LEFT", 0) | getattr(E, "BRANCH_RIGHT", 0))
        DISABLE = _mon.DISABLE
        owner = self.owner
        frames = self.frames
        codes = self.codes
        ev_list = self.ev
        t0 = self.t0
        lines_on = self.lines_on
        backend = self

        def py_start(code, offset):
            too_deep = False
            try:
                info = codes.get(code)
                if info is None:
                    if not is_user_file(code.co_filename):
                        return DISABLE
                    if _get_ident() != owner:
                        backend.foreign_lane_seen = True
                        return None
                    info = backend._code_info(code)
                elif _get_ident() != owner:
                    backend.foreign_lane_seen = True
                    return None
                if backend._stop_request is not None:
                    backend._limits()
                    return None
                if backend.active:
                    frame = _getframe(1)
                    if not lines_on[0]:
                        # structure mode: the caller may be on a silent line (LINE disabled),
                        # e.g. an operator calling a user dunder; settle its earlier stores
                        # first so they precede this frame.enter, as in line mode
                        caller = frame.f_back
                        cst = frames.get(id(caller)) if caller is not None else None
                        if caller is not None and cst is not None and cst.line is not None and caller.f_lineno != cst.line:
                            backend._flush(cst, caller)
                            cst.line = caller.f_lineno
                    # The raised limit is the recorder's room, not the program's.
                    if backend.headroom:
                        limit = sys.getrecursionlimit()
                        if limit == backend.raised_to:
                            limit -= backend.headroom
                        else:
                            limit = backend._adopt_limit(limit)
                        if backend.overhead is None:
                            backend.overhead = _stack_depth() - 1
                        elif len(frames) * 2 >= limit:
                            too_deep = _too_deep(limit + backend.overhead + 2)  # +1: _too_deep itself
                    if not too_deep:
                        backend._enter(frame, info)
            except Exception as exc:  # noqa: BLE001 - fail open
                backend._fail(exc)
            if too_deep:
                error = RecursionError("maximum recursion depth exceeded")
                error.__algoverse_limit__ = True  # type: ignore[attr-defined]
                raise error
            return None

        def jump(code, off, dest):
            ln = backend.back_edges.get(code, {}).get(off)
            if ln is None or dest >= off:
                return DISABLE
            line(code, ln, _getframe(1))
            return None

        def line(code, ln, frame=None):
            if _get_ident() != owner:
                return None
            try:
                frame = frame or _getframe(1)
                st = frames.get(id(frame))
                if st is None or st.info.code is not code:
                    st = backend._attach(frame, code)
                    if st is None:
                        return None
                elif st.line is not None:
                    st.next_line = ln
                    backend._flush(st, frame)
                    st.next_line = None
                if lines_on[0]:
                    st.line = ln
                    ev_list.append((0, len(ev_list), _now() - t0, st.fr, st.info.fid, ln))
                elif ln in st.info.silent or getattr(st.info.lines.get(ln), "range_for", False):
                    # range_for is disabled only in structure mode (this branch
                    # is not taken when lines_on). Previous line is already flushed;
                    # _capture_bind keeps hinted indices valid if that flush was delayed.
                    st.line = ln
                    backend._capture_bind(st, frame, ln)
                    if len(ev_list) >= backend.next_checkpoint or backend._stop_request is not None:
                        backend._limits()
                    return DISABLE
                else:
                    st.line = ln
                    backend._capture_bind(st, frame, ln)
                if len(ev_list) >= backend.next_checkpoint or backend._stop_request is not None:
                    backend._limits()
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def branch(code, off, dest):
            try:
                info = codes.get(code)
                if info is None or off in info.for_iters or not lines_on[0]:
                    return DISABLE
                if _get_ident() != owner:
                    return None
                target = info.jumps.get(off)
                if target is None:
                    return DISABLE
                st = frames.get(id(_getframe(1)))
                if st is None:
                    return None
                ev_list.append((1, len(ev_list), _now() - t0, st.fr, info.fid, info.off_line.get(off, st.line or 1),
                                "taken" if dest == target else "not_taken", info.jump_if.get(off)))
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def call(code, off, callable_, arg0):
            if _get_ident() != owner:
                return None
            lib = _library_call(callable_)
            if lib is not None:
                try:
                    st = frames.get(id(_getframe(1)))
                    if st is not None:
                        name, self_obj = lib
                        target = self_obj if self_obj is not None else arg0
                        if target is not None:
                            backend._emit("call.native", "observed", lane=0, fr=st.fr, fn=name, args=[backend.enc(target)])
                        st.dirty = True
                except Exception as exc:  # noqa: BLE001
                    backend._fail(exc)
                # This call can run again at the same instruction (a loop).
                # DISABLE would turn that instruction off, so the second
                # heappop would vanish and its list edit would never be diffed.
                return None
            if id(callable_) in _PURE_CALLABLES:
                return DISABLE
            try:
                st = frames.get(id(_getframe(1)))
                if st is not None:
                    st.dirty = True
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def py_return(code, off, retval):
            if _get_ident() != owner:
                return None
            try:
                if backend._stop_request is not None:
                    backend._limits()
                    return None
                frame = _getframe(1)
                st = frames.pop(id(frame), None)
                if st is None or st.info.code is not code:
                    return None
                if st.line is not None:
                    backend._flush(st, frame)
                backend._emit("frame.exit", "observed", lane=0, fr=st.fr, how="return", v=backend.enc(retval))
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def py_yield(code, off, retval):
            if _get_ident() != owner:
                return None
            try:
                frame = _getframe(1)
                st = frames.get(id(frame))
                if st is None:
                    return None
                if st.line is not None:
                    backend._flush(st, frame)
                    st.line = None
                backend._emit("frame.exit", "observed", lane=0, fr=st.fr, how="yield", v=backend.enc(retval))
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def py_resume(code, off):
            if _get_ident() != owner:
                return None
            try:
                frame = _getframe(1)
                st = frames.get(id(frame))
                if st is None:
                    st = backend._attach(frame, code)
                    return None
                backend._emit("frame.resume", "observed", lane=0, fr=st.fr, how="next")
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def py_throw(code, off, exc_):
            # close() and throw() resume a suspended frame without PY_RESUME.
            if code not in codes or _get_ident() != owner:
                return None
            try:
                st = frames.get(id(_getframe(1)))
                if st is not None:
                    backend._emit("frame.resume", "observed", lane=0, fr=st.fr, how="throw")
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def py_unwind(code, off, exc_):
            if code not in codes or _get_ident() != owner:
                return None
            try:
                if backend._stop_request is not None:
                    backend._limits()
                    return None
                frame = _getframe(1)
                st = frames.pop(id(frame), None)
                if st is None:
                    return None
                if st.line is not None:
                    backend._flush(st, frame)
                backend._emit("frame.exit", "observed", lane=0, fr=st.fr, how="unwind")
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
            return None

        def mk_exc(kind):
            def handler(code, off, exc_):
                if code not in codes or _get_ident() != owner:
                    return None
                try:
                    if backend._stop_request is not None:
                        backend._limits()
                        return None
                    st = frames.get(id(_getframe(1)))
                    if st is None:
                        return None
                    if kind != "exc.raise" and off in st.info.cleanup:
                        return None
                    t = type(exc_)
                    ref: dict[str, Any] = {"type": t.__name__ if isinstance(getattr(t, "__name__", None), str) else "BaseException"}
                    mod = getattr(t, "__module__", None)
                    if isinstance(mod, str):
                        ref["module"] = mod
                    if kind == "exc.raise":
                        try:
                            args = _EXC_ARGS(exc_)
                        except Exception:  # noqa: BLE001
                            args = None
                        if type(args) is tuple:
                            ref["args"] = [backend.enc(a) for a in args[:4]]
                    info = st.info
                    ln = info.handler_line.get(off) if kind == "exc.handled" else None
                    loc = {"f": info.fid, "l": ln or info.off_line.get(off, st.line or info.firstline)}
                    if kind == "exc.raise":
                        # exact failing sub-expression, as CPython reports it (rare event: cheap)
                        try:
                            pl, pel, pc, pec = list(code.co_positions())[off // 2]
                            if pl == pel == loc["l"] and pc is not None and pec is not None and pec > pc:
                                loc["c"], loc["ec"] = pc, pec
                        except Exception:  # noqa: BLE001, S110 - the column is optional detail
                            pass
                    backend._emit(kind, "observed", lane=0, fr=st.fr, loc=loc, exc=ref)
                except Exception as e:  # noqa: BLE001
                    backend._fail(e)
                return None
            return handler

        tool = self.tool
        reg = _mon.register_callback
        reg(tool, E.PY_START, py_start)
        reg(tool, E.LINE, line)
        reg(tool, E.JUMP, jump)
        reg(tool, E.CALL, call)
        reg(tool, E.PY_RETURN, py_return)
        reg(tool, E.PY_YIELD, py_yield)
        reg(tool, E.PY_RESUME, py_resume)
        reg(tool, E.PY_UNWIND, py_unwind)
        reg(tool, E.PY_THROW, py_throw)
        reg(tool, E.RAISE, mk_exc("exc.raise"))
        reg(tool, E.RERAISE, mk_exc("exc.reraise"))
        reg(tool, E.EXCEPTION_HANDLED, mk_exc("exc.handled"))
        if hasattr(E, "BRANCH"):
            reg(tool, E.BRANCH, branch)
        else:  # 3.14+
            reg(tool, E.BRANCH_LEFT, branch)
            reg(tool, E.BRANCH_RIGHT, branch)
        self._registered = [E.PY_START, E.LINE, E.JUMP, E.CALL, E.PY_RETURN, E.PY_YIELD, E.PY_RESUME, E.PY_UNWIND, E.PY_THROW,
                            E.RAISE, E.RERAISE, E.EXCEPTION_HANDLED] + (
            [E.BRANCH] if hasattr(E, "BRANCH") else [E.BRANCH_LEFT, E.BRANCH_RIGHT])

    # ------------------------------------------------------------------ lifecycle
    def start(self, attach_frame=None) -> bool:
        if _mon is None:
            return False
        for tool in (4, 3, 5, 2, 1, 0):
            try:
                if _mon.get_tool(tool) is None:
                    _mon.use_tool_id(tool, self.TOOL_NAME)
                    self.tool = tool
                    break
            except ValueError:
                continue
        if self.tool is None:
            self._emit("diag", "observed", level="warning", code="no_tool_id",
                       message="all sys.monitoring tool ids are in use; tracing disabled")
            self._emit("gap", "observed", reason="unsupported", scope="events", detail="no free sys.monitoring tool id")
            self.failed = True
            return False
        self._install()
        self._emit("lane.start", "observed", lane=0, kind="main", name=threading.current_thread().name,
                   native=self.owner)
        self.active = True
        E = _mon.events
        if attach_frame is not None and is_user_file(attach_frame.f_code.co_filename):
            info = self.codes.get(attach_frame.f_code) or self._code_info(attach_frame.f_code)
            st = self._enter(attach_frame, info, attached=True)
            st.line = None
        _mon.set_events(self.tool, E.PY_START | E.PY_UNWIND | E.PY_THROW | E.RAISE | E.RERAISE | E.EXCEPTION_HANDLED)
        return True

    def _disable_hooks(self) -> None:
        tool = self.tool
        if tool is None:
            return
        self.tool = None
        try:
            _mon.set_events(tool, 0)
            for code in list(self.codes):
                try:
                    _mon.set_local_events(tool, code, 0)
                except Exception:  # noqa: BLE001, S110 - teardown must not reach user code
                    pass
            for e in getattr(self, "_registered", ()):
                _mon.register_callback(tool, e, None)
        finally:
            try:
                _mon.free_tool_id(tool)
            except Exception:  # noqa: BLE001, S110 - teardown must not reach user code
                pass
            try:
                _mon.restart_events()
            except Exception:  # noqa: BLE001, S110 - teardown must not reach user code
                pass

    def _hooks_removed(self) -> bool:
        """Whether the program took the recorder off; reclaims a freed id so its events can be turned off."""
        holder = _mon.get_tool(self.tool)
        if holder is None:
            _mon.use_tool_id(self.tool, self.TOOL_NAME)
            return True
        if holder != self.TOOL_NAME:
            self.tool = None  # someone else's now: leave it alone
            return True
        return not _mon.get_events(self.tool)

    def _emit_detached(self) -> None:
        self._emit("gap", "observed", reason="detached", scope="events",
                   detail="the program removed the recorder's hooks; what ran after that is not recorded")

    def stop(self, attach_frame=None) -> None:
        if self._stop_request is not None:  # asked for while the program ran no recorded code
            self.stop_recording(*self._stop_request)
        was_active = self.active
        self.active = False
        removed = was_active and self.tool is not None and self._hooks_removed()
        if removed:
            self._emit_detached()
        if self.tool is not None and attach_frame is not None and not self.failed and not removed:
            st = self.frames.pop(id(attach_frame), None)
            if st is not None:
                try:
                    if st.line is not None:
                        self._flush(st, attach_frame)
                    self._emit("frame.exit", "observed", lane=0, fr=st.fr, how="return",
                               x={"py": {"detached": True}})
                except Exception as exc:  # noqa: BLE001
                    self._fail(exc)
        self._disable_hooks()
        if not was_active:
            return
        if self.foreign_lane_seen:
            self._emit("gap", "observed", reason="unsupported", scope="lanes",
                       detail="in-scope code ran on another thread; only the calling thread is recorded")
        self._report_late_state()
        self._emit("lane.end", "observed", lane=0)

    def _report_late_state(self) -> None:
        """A scalar subclass recorded as a plain value may have gained attributes since."""
        for name in sorted({name for state, name in self.scalar_states.values() if state}):
            self._emit("gap", "observed", reason="unsupported", scope="values",
                       detail=f"attributes of a value of type {name} are not recorded")

    def _fail(self, exc: BaseException) -> None:
        if getattr(exc, "__algoverse_timeout__", False):
            # The hard limit arrived while a callback was running: it is the program's, not ours.
            self.stop_recording("timeout", "the run timeout expired; the program was stopped")
            self._disable_hooks()
            raise exc
        if self.failed:
            return
        self.failed = True
        self.error = exc
        self.active = False
        try:
            self._disable_hooks()
        except Exception:  # noqa: BLE001, S110 - the gap below matters more than the hooks
            pass
        try:
            self._emit("gap", "observed", reason="tracer_error", scope="events",
                       detail=f"{type(exc).__name__}: {exc}"[:500])
            self._emit("diag", "observed", level="error", code="tracer_error",
                       message=f"tracing stopped after an internal error ({type(exc).__name__}); "
                               "the program continues unchanged")
            self.checkpoint()
        except Exception:  # noqa: BLE001, S110 - finish() adds the tracer_error gap if this could not
            pass
        try:
            text = f"{type(exc).__name__}: {exc}"
        except Exception:  # noqa: BLE001 - an exception whose str() raises
            text = type(exc).__name__
        notice(f"tracing stopped after an internal error: {text}")

    def _limits(self) -> None:
        """Recording limits. They only ever stop or reduce *recording*: hooks are
        released, an explicit ``gap`` is emitted, and the user's program keeps
        running unchanged (it is never interrupted or terminated)."""
        n = len(self.ev)
        if self.stopped_for_limit:
            return
        if self._stop_request is not None:
            self.stop_recording(*self._stop_request)
            return
        reason = None
        b = None
        if self.max_bytes is not None:
            from ..ir.writer import approx_len
            ev = self.ev
            b = self.bytes_est
            # estimate from every 16th event (x16): bounded cost, documented as approximate
            start = self.measured_upto
            for i in range(start, n, 16):
                b += (approx_len(ev[i]) + 1) * 16
            self.bytes_est = b
            self.measured_upto = start + ((n - start + 15) // 16) * 16
        if n >= self.max_events:
            reason = "max_events"
            detail = f"max_events={self.max_events} reached; recording stopped, program continued"
        elif b is not None and self.max_bytes is not None and b >= self.max_bytes:
            reason = "max_bytes"
            detail = f"max_bytes={self.max_bytes} reached (~{b} bytes); recording stopped, program continued"
        elif self.lines_on[0] and not self.degraded:
            # degrade before stopping: at 3/4 of a limit, drop line/branch detail first
            why = None
            if n >= self.max_events * 3 // 4:
                why = "max_events"
            elif b is not None and self.max_bytes is not None and b >= self.max_bytes * 3 // 4:
                why = "max_bytes"
            if why is not None:
                self._degrade(why, n)
        if reason is not None:
            self.stop_recording(reason, detail)
            return
        if n >= self.next_checkpoint_at:
            self.checkpoint()
            self.next_checkpoint_at = len(self.ev) + self.checkpoint_every
        self.next_checkpoint = min(self.next_checkpoint_at, len(self.ev) + self.LIMIT_STRIDE)

    def _degrade(self, why: str, n: int) -> None:
        """First response to a recording limit: stop line/branch detail only.
        Frames, variables, object mutations and exceptions keep recording; the
        user's program is untouched. Declared with a gap + diag + checkpoint."""
        self.degraded = True
        self.lines_on[0] = False
        self._on_degrade()
        limit = self.max_events if why == "max_events" else self.max_bytes
        detail = (f"degraded at 3/4 of {why}={limit}: line and branch events are no longer recorded; "
                  "frames, variables, object mutations and exceptions continue")
        self._emit("gap", "observed", reason=why, scope="events", from_seq=n, detail=detail)
        self._emit("diag", "observed", level="warning", code=f"degrade_{why}", message=detail,
                   component="trace", hint="raise the limit, or use detail=\"structure\" for long runs")
        self.checkpoint()

    def request_stop(self, reason: str, detail: str) -> None:
        """Ask for recording to stop (any thread). The traced thread does it at its next event,
        so nothing races its appends; ``stop`` does it if no event comes."""
        self._stop_request = (reason, detail)

    def stop_recording(self, reason: str, detail: str) -> None:
        """End recording and leave the program running, untraced and unchanged."""
        if self.stopped_for_limit or self.failed:
            return
        self.stopped_for_limit = True
        self._stop_request = None
        self.active = False
        # The gap is written before the hooks come off: without them the program runs at full
        # speed and may finish, and the recording be closed, at once.
        self._emit("gap", "observed", reason=reason, scope="events", from_seq=len(self.ev), detail=detail)
        self._disable_hooks()
        if reason != "timeout":
            self._emit("diag", "observed", level="warning", code=f"limit_{reason}", message=detail,
                       component="trace", hint="raise the limit, e.g. @trace(max_events=...), or trace a smaller input")
        self.checkpoint()
        self._release()

    def _adopt_limit(self, limit: int) -> int:
        """The program set ``limit`` itself: the recorder's room goes on top of it. Returns the
        limit the program means."""
        self.made_limits.add(self.raised_to)
        if limit not in self.made_limits:  # one it read while traced already has the room
            try:
                sys.setrecursionlimit(limit + self.headroom)
            except (RecursionError, ValueError, OverflowError):
                return limit
            limit += self.headroom
            self.made_limits.add(limit)
        self.raised_to = limit
        self.chosen_limit = limit - self.headroom
        return self.chosen_limit

    def _release(self) -> None:
        """Nothing more is recorded: let go of the program's objects and give it back its own recursion limit."""
        self.frames.clear()
        self.reg.clear()  # holding these would delay the program's own finalisers
        self.oreg.clear()
        if not self.headroom or _get_ident() != self.owner:
            return
        if sys.getrecursionlimit() != self.raised_to:  # the program chose its own: it is not ours to adjust
            self.headroom = 0
            return
        # The frames under the program stay; the callback that was among them no longer runs.
        native = sys.getrecursionlimit() - self.headroom + max((self.overhead or 0) - 1, 0)
        try:
            sys.setrecursionlimit(native)
        except (RecursionError, ValueError):  # already deeper than that: keep the room it has
            return
        self.native_limit = native
        self.headroom = 0

    def detach_for_timeout(self, seconds: float) -> None:
        """The hard limit passed (timeout thread): the trace must say the program was cut."""
        if self.failed:
            return
        detail = f"timeout={seconds}s (opt-in execution policy) expired"
        if not self.stopped_for_limit:
            self.request_stop("timeout", detail)
        elif not any(g.get("reason") == "timeout" for g in self.log.of_kind("gap")):
            self._emit("gap", "observed", reason="timeout", scope="events", from_seq=len(self.ev), detail=detail)

    def checkpoint(self) -> None:
        objs = []
        for entry in list(self.reg.values()):
            obj = entry[1]
            t = type(obj)
            objs.append({"oid": entry[0], "gen": 1, "type": _typeref(t),
                         "snap": self._snapshot(obj, entry[2], 0)})
        for entry in list(self.oreg.values()):
            obj = entry[1]()
            if obj is None:
                continue
            objs.append({"oid": entry[0], "gen": 1, "type": _obj_typeref(type(obj)),
                         "snap": self._obj_snap(entry[2], entry[3], 0)})
        frames = []
        for st in self.frames.values():
            locals = []
            for k, v in st.vals.items():
                if type(v) is int:
                    v = {"t": "int", "v": v}
                item = {"name": k, "v": v}
                if st.receiver is not None and k == st.receiver:
                    item["receiver"] = True
                locals.append(item)
            frames.append({"fr": st.fr, "fn": _fn_ref(st.info), "locals": locals})
        self._emit("checkpoint", "reconstructed", objects=objs, lanes=[{"lane": 0, "frames": frames}])
        self.next_checkpoint_at = len(self.ev) + self.checkpoint_every
        self.next_checkpoint = min(self.next_checkpoint_at, len(self.ev) + self.LIMIT_STRIDE)
