| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `compare` | 10 | 0 | 2 | 1.00 | 0.83 |  | kth_order_statistic, sum_of_subsets |
| op `read` | 13 | 2 | 1 | 0.87 | 0.93 | partition_linked_list, remove_nth_from_end | prefix_evaluation |
| op `write` | 5 | 1 | 2 | 0.83 | 0.71 | partition_linked_list | integer_partition, matrix_chain_order |
| op `push` | 4 | 0 | 1 | 1.00 | 0.80 |  | monotonic_window |
| op `pop` | 4 | 0 | 1 | 1.00 | 0.80 |  | monotonic_window |
| op `enqueue` | 0 | 0 | 1 | n/a | 0.00 |  | monotonic_window |
| op `dequeue` | 0 | 0 | 1 | n/a | 0.00 |  | monotonic_window |
| op `insert` | 3 | 1 | 0 | 0.75 | 1.00 | partition_linked_list |  |
| op `delete` | 0 | 1 | 0 | 0.00 | n/a | monotonic_window |  |
| op `link` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `unlink` | 2 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `visit` | 0 | 1 | 1 | 0.00 | 0.00 | palindrome_partitioning | dijkstra_matrix |
| op `relax` | 0 | 0 | 1 | n/a | 0.00 |  | dijkstra_matrix |
| op `cell_update` | 2 | 0 | 1 | 1.00 | 0.67 |  | palindrome_partitioning |
| structure `array` | 13 | 1 | 0 | 0.93 | 1.00 | partition_linked_list |  |
| structure `string` | 2 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `matrix` | 4 | 1 | 0 | 0.80 | 1.00 | boruvka_mst |  |
| structure `map` | 1 | 0 | 1 | 1.00 | 0.50 |  | prefix_evaluation |
| structure `set` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `linked_list` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `queue` | 0 | 0 | 1 | n/a | 0.00 |  | monotonic_window |
| structure `tree` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `graph` | 1 | 0 | 1 | 1.00 | 0.50 |  | dijkstra_matrix |
| structure `call_tree` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.887, recall 0.797 (TP 47, FP 6, FN 12).
Micro-average structures: precision 0.947, recall 0.923 (TP 36, FP 2, FN 3).
Integrity: 931 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
