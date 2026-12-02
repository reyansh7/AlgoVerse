| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 19 | 3 | 0 | 0.86 | 1.00 | pancake_sort, rotate_matrix, iterative_merge_sort |  |
| op `compare` | 55 | 0 | 12 | 1.00 | 0.82 |  | quick_sort, gnome_sort, dutch_national_flag_sort, wiggle_sort, balanced_parentheses, swap_nodes, min_heap_nodes, bipartite_bfs, bfs_shortest_path, count_islands, recursive_insertion_sort, iterative_merge_sort |
| op `read` | 80 | 0 | 3 | 1.00 | 0.96 |  | quick_select, balanced_parentheses, check_anagrams |
| op `write` | 25 | 3 | 2 | 0.89 | 0.93 | edit_distance, bfs_queue_class, dfs_topological_globals | bellman_ford, check_anagrams |
| op `push` | 11 | 0 | 2 | 1.00 | 0.85 |  | dijkstra_heapq, linked_stack |
| op `pop` | 11 | 0 | 2 | 1.00 | 0.85 |  | dijkstra_heapq, linked_stack |
| op `enqueue` | 6 | 1 | 3 | 0.86 | 0.67 | merge_sort | circular_queue, queue_by_two_stacks, linked_queue |
| op `dequeue` | 6 | 1 | 3 | 0.86 | 0.67 | merge_sort | circular_queue, queue_by_two_stacks, linked_queue |
| op `insert` | 22 | 2 | 3 | 0.92 | 0.88 | dijkstra_heapq, word_search | bipartite_bfs, check_anagrams, check_cycle |
| op `delete` | 6 | 2 | 1 | 0.75 | 0.86 | infix_to_postfix, dijkstra_heapq | check_cycle |
| op `link` | 13 | 0 | 1 | 1.00 | 0.93 |  | merge_two_lists |
| op `unlink` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `visit` | 9 | 1 | 3 | 0.90 | 0.75 | minimum_partition | bipartite_bfs, dfs_topological_globals, word_search |
| op `relax` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `cell_update` | 9 | 0 | 1 | 1.00 | 0.90 |  | minimum_partition |
| structure `array` | 58 | 2 | 5 | 0.97 | 0.92 | count_islands, spiral_traversal | linear_search, merge_two_lists, min_heap_nodes, max_subarray_sum, pascal_triangle |
| structure `string` | 11 | 0 | 1 | 1.00 | 0.92 |  | check_anagrams |
| structure `matrix` | 15 | 0 | 1 | 1.00 | 0.94 |  | spiral_traversal |
| structure `map` | 7 | 0 | 3 | 1.00 | 0.70 |  | postfix_evaluation, bipartite_bfs, check_anagrams |
| structure `set` | 7 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `linked_list` | 10 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 8 | 0 | 1 | 1.00 | 0.89 |  | linked_stack |
| structure `queue` | 6 | 1 | 3 | 0.86 | 0.67 | merge_sort | circular_queue, queue_by_two_stacks, linked_queue |
| structure `tree` | 5 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `heap` | 4 | 0 | 1 | 1.00 | 0.80 |  | dijkstra_heapq |
| structure `graph` | 12 | 0 | 1 | 1.00 | 0.92 |  | dfs_topological_globals |
| structure `call_tree` | 28 | 0 | 0 | 1.00 | 1.00 |  |  |

Micro-average ops: precision 0.955, recall 0.885 (TP 278, FP 13, FN 36).
Micro-average structures: precision 0.983, recall 0.914 (TP 171, FP 3, FN 16).
Integrity: 5729 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
