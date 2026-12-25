"""The recording budget a hard timeout implies.

Standard library only: the traced process imports this.
"""


def default_record_budget(timeout: float) -> float:
    """Far enough inside ``timeout`` that a program slowed only by tracing can still finish untraced."""
    return max(0.5 * timeout, timeout - max(2.0, 0.25 * timeout))
