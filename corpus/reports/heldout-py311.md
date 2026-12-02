| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `compare` | 8 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `read` | 10 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `write` | 3 | 2 | 0 | 0.60 | 1.00 | bfs_queue_class, dfs_topological_globals |  |
| op `push` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `pop` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `enqueue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `dequeue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `insert` | 5 | 1 | 1 | 0.83 | 0.83 | word_search | check_cycle |
| op `delete` | 1 | 0 | 1 | 1.00 | 0.50 |  | check_cycle |
| op `link` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `unlink` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `visit` | 2 | 1 | 2 | 0.67 | 0.50 | minimum_partition | dfs_topological_globals, word_search |
| op `relax` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `cell_update` | 1 | 0 | 1 | 1.00 | 0.50 |  | minimum_partition |
| structure `array` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `string` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `matrix` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `map` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `set` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `linked_list` | 2 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `queue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `tree` | 2 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `graph` | 2 | 0 | 1 | 1.00 | 0.67 |  | dfs_topological_globals |
| structure `call_tree` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.900, recall 0.878 (TP 36, FP 4, FN 5).
Micro-average structures: precision 1.000, recall 0.969 (TP 31, FP 0, FN 1).
Integrity: 844 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
