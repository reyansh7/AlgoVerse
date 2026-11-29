| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 4 | 1 | 0 | 0.80 | 1.00 | iterative_merge_sort |  |
| op `compare` | 12 | 0 | 2 | 1.00 | 0.86 |  | recursive_insertion_sort, iterative_merge_sort |
| op `read` | 16 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `write` | 5 | 2 | 0 | 0.71 | 1.00 | bfs_queue_class, dfs_topological_globals |  |
| op `push` | 0 | 0 | 1 | n/a | 0.00 |  | linked_stack |
| op `pop` | 0 | 0 | 1 | n/a | 0.00 |  | linked_stack |
| op `enqueue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `dequeue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `insert` | 6 | 1 | 1 | 0.86 | 0.86 | word_search | check_cycle |
| op `delete` | 2 | 0 | 1 | 1.00 | 0.67 |  | check_cycle |
| op `link` | 5 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `unlink` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `visit` | 2 | 1 | 2 | 0.67 | 0.50 | minimum_partition | dfs_topological_globals, word_search |
| op `relax` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `cell_update` | 1 | 0 | 1 | 1.00 | 0.50 |  | minimum_partition |
| structure `array` | 13 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `string` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `matrix` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `map` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `set` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `linked_list` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 0 | 0 | 1 | n/a | 0.00 |  | linked_stack |
| structure `queue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `tree` | 2 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `graph` | 2 | 0 | 1 | 1.00 | 0.67 |  | dfs_topological_globals |
| structure `call_tree` | 10 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.917, recall 0.859 (TP 55, FP 5, FN 9).
Micro-average structures: precision 1.000, recall 0.953 (TP 41, FP 0, FN 2).
Integrity: 1284 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
