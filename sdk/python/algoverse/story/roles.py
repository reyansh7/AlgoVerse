"""
Permanent educational visual roles.

Colors keep one meaning across every algorithm. Red is reserved for errors.
"""

from __future__ import annotations

# Role → hex (must stay in sync with src/lib/visual-language.ts)
ROLE_COLORS = {
    "pointer": "#60a5fa",  # blue — current pointer / bounds
    "compare": "#fb923c",  # orange — element(s) under comparison
    "candidate": "#fbbf24",  # gold — current best / minimum / key
    "finalized": "#34d399",  # green — sorted / visited / done
    "inactive": "#3a4a63",  # gray — not in focus
    "special": "#c084fc",  # purple — pivot / special node
    "mutate": "#2ee6a6",  # accent — just moved / swapped (not error)
    "error": "#ff6b8a",  # red — errors only
}

# Map Trace HighlightKind → educational role
KIND_TO_ROLE = {
    "comparing": "compare",
    "swapped": "mutate",
    "selected": "candidate",
    "sorted": "finalized",
    "pivot": "special",
    "found": "finalized",
    "current": "pointer",
    "searching": "pointer",
    "left": "pointer",
    "right": "pointer",
    "merged": "finalized",
    "minimum": "candidate",
    "active": "pointer",
    "visited": "finalized",
    "write": "mutate",
}
