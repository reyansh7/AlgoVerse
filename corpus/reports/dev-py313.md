| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 15 | 2 | 0 | 0.88 | 1.00 | pancake_sort, rotate_matrix |  |
| op `compare` | 43 | 0 | 10 | 1.00 | 0.81 |  | quick_sort, gnome_sort, dutch_national_flag_sort, wiggle_sort, balanced_parentheses, swap_nodes, min_heap_nodes, bipartite_bfs, bfs_shortest_path, count_islands |
| op `read` | 64 | 0 | 3 | 1.00 | 0.96 |  | quick_select, balanced_parentheses, check_anagrams |
| op `write` | 20 | 1 | 2 | 0.95 | 0.91 | edit_distance | bellman_ford, check_anagrams |
| op `push` | 11 | 0 | 1 | 1.00 | 0.92 |  | dijkstra_heapq |
| op `pop` | 11 | 0 | 1 | 1.00 | 0.92 |  | dijkstra_heapq |
| op `enqueue` | 5 | 1 | 3 | 0.83 | 0.63 | merge_sort | circular_queue, queue_by_two_stacks, linked_queue |
| op `dequeue` | 5 | 1 | 3 | 0.83 | 0.63 | merge_sort | circular_queue, queue_by_two_stacks, linked_queue |
| op `insert` | 16 | 1 | 2 | 0.94 | 0.89 | dijkstra_heapq | bipartite_bfs, check_anagrams |
| op `delete` | 4 | 2 | 0 | 0.67 | 1.00 | infix_to_postfix, dijkstra_heapq |  |
| op `link` | 8 | 0 | 1 | 1.00 | 0.89 |  | merge_two_lists |
| op `unlink` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `visit` | 7 | 0 | 1 | 1.00 | 0.88 |  | bipartite_bfs |
| op `relax` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `cell_update` | 8 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `array` | 45 | 2 | 5 | 0.96 | 0.90 | count_islands, spiral_traversal | linear_search, merge_two_lists, min_heap_nodes, max_subarray_sum, pascal_triangle |
| structure `string` | 8 | 0 | 1 | 1.00 | 0.89 |  | check_anagrams |
| structure `matrix` | 12 | 0 | 1 | 1.00 | 0.92 |  | spiral_traversal |
| structure `map` | 6 | 0 | 3 | 1.00 | 0.67 |  | postfix_evaluation, bipartite_bfs, check_anagrams |
| structure `set` | 4 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `linked_list` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 8 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `queue` | 5 | 1 | 3 | 0.83 | 0.63 | merge_sort | circular_queue, queue_by_two_stacks, linked_queue |
| structure `tree` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 4 | 0 | 1 | 1.00 | 0.80 |  | dijkstra_heapq |
| structure `graph` | 10 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `call_tree` | 18 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.965, recall 0.892 (TP 223, FP 8, FN 27).
Micro-average structures: precision 0.977, recall 0.903 (TP 130, FP 3, FN 14).
Integrity: 4445 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
