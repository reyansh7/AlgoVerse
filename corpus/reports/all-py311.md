| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 4 | 1 | 0 | 0.80 | 1.00 | rotate_matrix |  |
| op `compare` | 34 | 0 | 7 | 1.00 | 0.83 |  | dutch_national_flag_sort, wiggle_sort, swap_nodes, min_heap_nodes, bipartite_bfs, bfs_shortest_path, count_islands |
| op `read` | 52 | 0 | 2 | 1.00 | 0.96 |  | quick_select, check_anagrams |
| op `write` | 17 | 3 | 2 | 0.85 | 0.89 | edit_distance, bfs_queue_class, dfs_topological_globals | bellman_ford, check_anagrams |
| op `push` | 6 | 0 | 1 | 1.00 | 0.86 |  | dijkstra_heapq |
| op `pop` | 6 | 0 | 1 | 1.00 | 0.86 |  | dijkstra_heapq |
| op `enqueue` | 5 | 0 | 2 | 1.00 | 0.71 |  | circular_queue, linked_queue |
| op `dequeue` | 5 | 0 | 2 | 1.00 | 0.71 |  | circular_queue, linked_queue |
| op `insert` | 19 | 2 | 3 | 0.90 | 0.86 | dijkstra_heapq, word_search | bipartite_bfs, check_anagrams, check_cycle |
| op `delete` | 4 | 1 | 1 | 0.80 | 0.80 | dijkstra_heapq | check_cycle |
| op `link` | 12 | 0 | 1 | 1.00 | 0.92 |  | merge_two_lists |
| op `unlink` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `visit` | 9 | 1 | 3 | 0.90 | 0.75 | minimum_partition | bipartite_bfs, dfs_topological_globals, word_search |
| op `relax` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `cell_update` | 9 | 0 | 1 | 1.00 | 0.90 |  | minimum_partition |
| structure `array` | 32 | 2 | 5 | 0.94 | 0.86 | count_islands, spiral_traversal | linear_search, merge_two_lists, min_heap_nodes, max_subarray_sum, pascal_triangle |
| structure `string` | 9 | 0 | 1 | 1.00 | 0.90 |  | check_anagrams |
| structure `matrix` | 15 | 0 | 1 | 1.00 | 0.94 |  | spiral_traversal |
| structure `map` | 5 | 0 | 3 | 1.00 | 0.63 |  | postfix_evaluation, bipartite_bfs, check_anagrams |
| structure `set` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `linked_list` | 9 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `queue` | 5 | 0 | 2 | 1.00 | 0.71 |  | circular_queue, linked_queue |
| structure `tree` | 5 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 2 | 0 | 1 | 1.00 | 0.67 |  | dijkstra_heapq |
| structure `graph` | 12 | 0 | 1 | 1.00 | 0.92 |  | dfs_topological_globals |
| structure `call_tree` | 19 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.959, recall 0.879 (TP 188, FP 8, FN 26).
Micro-average structures: precision 0.984, recall 0.899 (TP 124, FP 2, FN 14).
Integrity: 3836 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
