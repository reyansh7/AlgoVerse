| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 4 | 1 | 0 | 0.80 | 1.00 | rotate_matrix |  |
| op `compare` | 26 | 0 | 7 | 1.00 | 0.79 |  | dutch_national_flag_sort, wiggle_sort, swap_nodes, min_heap_nodes, bipartite_bfs, bfs_shortest_path, count_islands |
| op `read` | 42 | 0 | 2 | 1.00 | 0.95 |  | quick_select, check_anagrams |
| op `write` | 14 | 1 | 2 | 0.93 | 0.88 | edit_distance | bellman_ford, check_anagrams |
| op `push` | 6 | 0 | 1 | 1.00 | 0.86 |  | dijkstra_heapq |
| op `pop` | 6 | 0 | 1 | 1.00 | 0.86 |  | dijkstra_heapq |
| op `enqueue` | 4 | 0 | 2 | 1.00 | 0.67 |  | circular_queue, linked_queue |
| op `dequeue` | 4 | 0 | 2 | 1.00 | 0.67 |  | circular_queue, linked_queue |
| op `insert` | 14 | 1 | 2 | 0.93 | 0.88 | dijkstra_heapq | bipartite_bfs, check_anagrams |
| op `delete` | 3 | 1 | 0 | 0.75 | 1.00 | dijkstra_heapq |  |
| op `link` | 8 | 0 | 1 | 1.00 | 0.89 |  | merge_two_lists |
| op `unlink` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `visit` | 7 | 0 | 1 | 1.00 | 0.88 |  | bipartite_bfs |
| op `relax` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `cell_update` | 8 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `array` | 25 | 2 | 5 | 0.93 | 0.83 | count_islands, spiral_traversal | linear_search, merge_two_lists, min_heap_nodes, max_subarray_sum, pascal_triangle |
| structure `string` | 6 | 0 | 1 | 1.00 | 0.86 |  | check_anagrams |
| structure `matrix` | 12 | 0 | 1 | 1.00 | 0.92 |  | spiral_traversal |
| structure `map` | 4 | 0 | 3 | 1.00 | 0.57 |  | postfix_evaluation, bipartite_bfs, check_anagrams |
| structure `set` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `linked_list` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `queue` | 4 | 0 | 2 | 1.00 | 0.67 |  | circular_queue, linked_queue |
| structure `tree` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 2 | 0 | 1 | 1.00 | 0.67 |  | dijkstra_heapq |
| structure `graph` | 10 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `call_tree` | 12 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.974, recall 0.879 (TP 152, FP 4, FN 21).
Micro-average structures: precision 0.979, recall 0.877 (TP 93, FP 2, FN 13).
Integrity: 2992 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
