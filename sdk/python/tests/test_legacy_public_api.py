"""The legacy visualizer is kept for backward compatibility (ADR-0013 and ADR-0014 amendments).

Its public names resolve, it still records, and recording does not change what the program does.
"""

from __future__ import annotations

import pytest

import algoverse
from algoverse.instrument.session import InstrumentationSession


@pytest.mark.parametrize("name", algoverse.__all__)
def test_every_public_name_resolves(name):
    assert getattr(algoverse, name) is not None
    assert name in dir(algoverse)


def _aliasing_program(values):
    alias = values
    inner = [values]
    values.sort()
    alias.append(9)
    return (alias is values, inner[0] is values, list(values))


def test_the_recorder_keeps_identity_aliases_and_in_place_changes():
    data = [3, 1, 2]
    session = InstrumentationSession(metadata={"initial": {"array": list(data)}}, algorithm="bubble_sort")
    assert session.run(_aliasing_program, data) == (True, True, [1, 2, 3, 9])
    assert data == [1, 2, 3, 9]


def test_the_decorator_keeps_identity_aliases_and_in_place_changes():
    data = [3, 1, 2]
    wrapped = algoverse.visualize(open_player=False)(_aliasing_program)
    assert wrapped(data) == (True, True, [1, 2, 3, 9])
    assert data == [1, 2, 3, 9]
