"""Algorithm Story layer — Trace as teaching narrative, not execution log."""

from .apply import apply_story
from .profiles import PROFILES, resolve_profile
from .roles import KIND_TO_ROLE, ROLE_COLORS
from .validate import StoryReport, validate_story

__all__ = [
    "PROFILES",
    "ROLE_COLORS",
    "KIND_TO_ROLE",
    "StoryReport",
    "apply_story",
    "resolve_profile",
    "validate_story",
]
