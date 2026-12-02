# Labelling conventions (M4 corpus)

Labels are written **from reading the upstream source and the driver**, at
program level: a type is listed when the program performs it at least once in
the traced run. They describe what the program does, not what a tracer can
see (so a tracer blind spot shows up as a false negative, not a missing label).

## Ops

| op | meaning |
|---|---|
| `swap` | two slots (or two objects' same field) exchange values in one statement |
| `compare` | a relational/equality comparison that involves element data (a value read from a container or node, or a value derived from one) and decides a branch (`if`/`elif`/`while`, or a conditional expression). Index/bound checks (`i < n`) and membership (`in`) are not compares |
| `read` | a subscript load (`a[i]`, `d[k]`, `s[i]`) |
| `write` | overwriting an existing slot, key or non-reference data field (creating a new attribute is not a write) |
| `push` / `pop` | add / remove at the same end of a container used LIFO (needs ≥1 removal in the run) |
| `enqueue` / `dequeue` | add at one end, remove at the other (FIFO; needs ≥1 removal) |
| `insert` / `delete` | other additions/removals (append to a plain list, new dict key, set add/remove, `del`) |
| `link` / `unlink` | a node's field is set to / cleared from another node of its own kind (holder fields like `self.head` are not links) |
| `visit` | a graph node (or grid cell in a traversal) is marked as visited (set/list/dict/flag) |
| `relax` | a distance-like value for a graph node is lowered |
| `cell_update` | a cell of a table (list of row lists) is written |

Most specific label per mutation: `swap` > `relax` > `visit` > `cell_update`
> `push/pop/enqueue/dequeue` > `write/insert/delete`.

## Structures

`array` (flat list used positionally), `string` (indexed/iterated text),
`matrix` (list of equal-role rows used cell by cell), `map`, `set`,
`linked_list`, `stack`, `queue` (both need ≥1 removal), `tree`, `heap`,
`graph` (adjacency dict/list/matrix or edge list), `call_tree` (recursion).

## Drivers (revision 2)

Drivers only call upstream functions. Revision 2 (made before any held-out
work) unpacks multi-argument inputs (`a, b = data`) so that the driver's own
`data[0]` subscripts are not counted as program reads; labels were not
changed. Only `search_sorted_matrix` still passes `len(data[0])`.

## Known label questions (counted as errors anyway)

- `pancake_sort`, `rotate_matrix` (dev), `iterative_merge_sort` (held-out):
  a two-element reversal / slice assignment exchanges two values; the engine
  calls it a swap, the label does not.
- `edit_distance` (dev): `self.word1 = ...` overwrites a data attribute (a
  `write` by the convention), not labelled.
- `merge_sort` (dev): a result list is consumed front-first across
  recursion; the engine calls it a queue.
- `count_islands`, `spiral_traversal` (dev): small constant lists read by
  position are labelled not-array.
- `bfs_queue_class` (held-out): `queue.Queue` bookkeeping
  (`unfinished_tasks`) is overwritten; by the convention that is a `write`,
  but it was not anticipated in the label.
- `word_search` (held-out): grid cells are marked in a set of int keys; the
  label says `visit`, the engine (no graph found) says `insert`.

## Known label errors (not corrected, counted against the engine)

- `check_cycle` (held-out): labelled `delete`, but with the driver's graph
  the cycle is detected before `rec_stk.remove(...)` executes, so the traced
  run performs no delete. Found while diagnosing the held-out run; kept so the
  held-out score is the first-run score. It lowers delete recall only.
