"""Async and thread SCOPE: transparency is required; observation is documented.

Transparency tests (no marker) must pass for every supported runtime shape.
Observation-coverage tests are ``xfail(strict=True)`` when the CURRENT tracer
does not support them: they document scope honestly, and they will turn red
(XPASS -> failure) the moment support lands, forcing the docs to be updated.
"""

from __future__ import annotations

import asyncio
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

from _harness import TRACERS, assert_same_outcome, capture, events_of, traced

pytestmark = pytest.mark.scope


@pytest.fixture(params=TRACERS)
def tracer(request) -> str:
    return request.param


async def async_compute(xs):
    await asyncio.sleep(0)
    xs.append(4)
    return sum(xs)


def threaded_fill(xs):
    lock = threading.Lock()

    def worker(k):
        with lock:
            xs.append(k)

    threads = [threading.Thread(target=worker, args=(k,)) for k in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    xs.sort()
    return len(xs)


def plain_sum(xs):
    total = 0
    for v in xs:
        total += v
    return total


def test_async_function_transparency(tracer):
    plain, under = [1, 2, 3], [1, 2, 3]
    expected = asyncio.run(async_compute(plain))
    got = asyncio.run(traced(tracer, async_compute)(under))
    assert (got, under) == (expected, plain)


@pytest.mark.xfail(strict=True, reason="UNSUPPORTED SCOPE: coroutine bodies run after the session stops "
                   "(visualize/session v0.2.0; @trace M3: the session ends when the coroutine object is "
                   "returned), so no body events are observed. Needs task lanes (IR v1 has `lane`; no backend "
                   "populates task ids yet).")
def test_async_body_is_observed(tracer):
    call = traced(tracer, async_compute)
    asyncio.run(call([1]))
    returns = [e for e in events_of(call.trace_doc(), "return") if e["data"].get("frame") == "async_compute"]
    assert returns and returns[-1]["data"].get("value") == 5


def test_threads_spawned_inside_traced_function_transparency(tracer):
    plain: list[int]
    under: list[int]
    plain, under = [], []
    assert_same_outcome(capture(threaded_fill, plain), capture(traced(tracer, threaded_fill), under))
    assert under == plain == [0, 1, 2, 3]


def test_traced_call_from_worker_thread(tracer):
    before = sys.gettrace()
    with ThreadPoolExecutor(max_workers=1) as pool:
        got = pool.submit(traced(tracer, plain_sum), [1, 2, 3]).result(timeout=30)
    assert got == 6
    assert sys.gettrace() is before


def test_previous_trace_function_is_restored(tracer):
    def outer_tracer(frame, event, arg):
        return None

    sys.settrace(outer_tracer)
    try:
        traced(tracer, plain_sum)([1, 2])
        assert sys.gettrace() is outer_tracer
    finally:
        sys.settrace(None)


@pytest.mark.xfail(strict=True, reason="UNSUPPORTED SCOPE: worker-thread frames are not observed "
                   "(visualize/session v0.2.0: settrace is per-thread, no thread id; @trace M3: both backends "
                   "record only the calling thread and mark other threads' user code with a gap).")
def test_worker_thread_frames_are_observed_with_thread_ids(tracer):
    call = traced(tracer, threaded_fill)
    call([])
    workers = [e for e in events_of(call.trace_doc(), "call") if e["data"].get("frame") == "worker"]
    assert workers and all("thread" in e for e in workers)
