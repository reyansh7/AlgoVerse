# Workloads, recording budgets and visualization budgets

AlgoVerse serves three kinds of programs. They differ in how much the recorder can capture and in how much a
screen can show, and the two limits are independent: a recording may hold a million events while the
screen shows twenty cells of one list.

## The three tiers

| Tier | What it is | What matters | Typical size |
|---|---|---|---|
| Interactive learning | A short program written to be watched: a sort of ten numbers, a BFS over a small graph | every step is narrated, every structure is drawn whole | under 5,000 events, structures under 20 items |
| Complex debugging | A real solution on a real input: a contest or interview problem at its normal size | the whole run is recorded; large structures are windowed around the action | 10,000 to 500,000 events, lists of hundreds, graphs of tens |
| Large stress | A solution at the problem's limits: 10^5 elements, 10^6 operations | the recording may end at a budget, says so, and stays truthful up to that point | recording stops at a cap |

A program is never shrunk to fit. The input is what the user wrote. When the recorder reaches a budget it stops
recording, writes a `gap`, marks the trace `complete: false`, and lets the program run on untraced to its real
exit, so its output and exit status match an untraced run.

## Recording budgets (what the tracer keeps)

| Adapter | Budget | Default | Override | When it ends |
|---|---|---|---|---|
| Python | events | 2,000,000 | `max_events` | `gap` reason `max_events`, scope `events` |
| Python | bytes | 200,000,000 | `max_bytes` | `gap` reason `max_bytes` |
| Python | wall time | none | `algoverse run --timeout S` | the process is stopped, `gap` reason `timeout` |
| C and C++ | debugger steps | 20,000 | `ALGOVERSE_MAX_STEPS` (100 to 1,000,000) | `gap` reason `max_events`; the program is then continued untraced |
| Java | debugger events | 20,000 (fixed) | none | `gap` reason `max_events`; the program is then continued untraced |
| Java | wall time | 120 s of tracing | `ALGOVERSE_TRACE_BUDGET_S` | the same gap, worded with the time used |

Raising a budget costs time and memory; lowering one never makes a recording wrong, only shorter. A budget is
never hidden: the Studio says "Recording stopped (max events); the program kept running" and the API reports
`analysis.recording.termination`.

## What a recording says about the program and about itself

These are two facts and they are reported separately.

- `analysis.program`: `outcome` and `exitCode`, copied from the recording's end record: how the program ended
  as far as the recording saw. Absent fields mean the recording does not say.
- `analysis.recording`: `complete`, and for an incomplete one `termination` (`execution_timeout`, `time_budget`,
  `event_limit`, `tracer_error`, `unsupported`, `detached` or `recording_gap`) and `executionContinued` (whether
  the program ran on after recording stopped, when the record says).

All four combinations are legitimate. A program that returned normally can have an incomplete recording (the
budget ended it); a recording can be complete for a program that raised an exception. The older top-level
`complete` and `outcome` fields are kept for existing readers. A reader that wants to know how the program ended
reads `analysis.program`; one that wants to know whether the recording is whole reads `analysis.recording`.

Any `gap` makes a trace incomplete. The one exception is C's documented "no language exceptions" note
(`unsupported`, scope `events`).

## Visualization budgets (what a panel draws)

The engine decides how many items a panel draws from the panel's size, not from the recording's size. What is
not drawn is counted and said. The window follows the first active item within a fixed reach: the first 64 items
of a list or string and the first 24 rows and columns of a matrix. A change past that reach is counted and said
in the narration, but is not drawn.

| Structure | Drawn at once (desktop panel) | The rest |
|---|---|---|
| Array, list, queue | as many cells as fit at 14 px or the width of the longest label, at most 64 | `+k` markers at both ends; the note reads "N items, k in view around the active one", and past 64 items "only the first 64 are windowed" |
| Numeric list over 24 items | bars, scaled by the run-wide maximum | one bar per item up to 2,000 bars |
| String | the characters that fit, from the first 64 | "N characters, a–b drawn" |
| Matrix | about 20 rows and 20 columns, from the first 24 of each | "rows a to b and columns c to d of R by C" |
| Set, map | rows that fit in the panel | "+k more" |
| Binary tree, heap | the subtree around the active node that fits, 15 to 63 nodes | "k of n nodes, around the active one"; a heap's deeper levels stay in its list below |
| Linked list | 10 to 50 nodes | the chain is windowed around the active node |
| Graph | up to 50 vertices (by panel area) | the active vertices and their neighbours first; "k of n vertices, around the active one" |
| Call stack | the frames that fit | "k deeper frames" |
| Call tree | the rows and columns around the current call | "N more calls out of view" |

Structures that do not fit the stage at their minimum size become chips below it and stay reachable (pin one
to bring it up). A set, list, queue or similar panel whose structures are all empty now and were never filled
before this step ranks far below the others, so a program that declares 27 sets and uses one draws the one and
chips the rest (`idle-panels.test.ts`). A panel that holds something, or held something earlier in the run, is
not retired by this rule.

`packages/trace/src/ir1/layout-bounds.test.ts` checks the rule on every regression recording: every panel is on
the stage, no two panels overlap, and every mark a panel owns is inside it. It includes recordings of 100
strings, a 255-vertex graph, 60-deep recursion and 24 by 24 grids.

## Edges: compare logical ids, not drawn segments

A graph panel reports `analysis.graph.logical[]`: one entry per relationship, with an id that is the same in
the data and on the screen: `a>b` for a directed link, `a|b` (the two keys sorted) for an undirected link,
and `a>a` for a link from a vertex to itself. Each drawn edge mark carries the same id in `Mark.logical`. A self-loop is
drawn as three line segments and a parallel link as one line with a count, so the number of drawn segments is not
the number of relationships. A check against the API compares the set of logical ids drawn with the set of
logical ids reported.

When the data does not say whether links have a direction (an edge list `[[u, v], ...]` read as pairs), the
graph is drawn without arrowheads and reports `directionKnown: false`.
