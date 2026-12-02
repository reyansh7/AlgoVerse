| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `compare` | 18 | 2 | 6 | 0.90 | 0.75 | pigeonhole_sort, min_window_substring | levenshtein_distance, fenwick_tree, fractional_knapsack, trapped_water, word_break, knapsack |
| op `read` | 29 | 0 | 2 | 1.00 | 0.94 |  | word_break, knapsack |
| op `write` | 13 | 0 | 7 | 1.00 | 0.65 |  | merge_intervals, levenshtein_distance, is_isomorphic, scc_kosaraju, longest_palindromic_subsequence, matrix_chain_order, max_product_subarray |
| op `push` | 0 | 1 | 0 | 0.00 | n/a | combination_sum |  |
| op `pop` | 0 | 1 | 0 | 0.00 | n/a | combination_sum |  |
| op `enqueue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `dequeue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `insert` | 12 | 5 | 0 | 0.71 | 1.00 | levenshtein_distance, min_window_substring, is_isomorphic, mst_kruskal, hash_table |  |
| op `delete` | 1 | 0 | 1 | 1.00 | 0.50 |  | combination_sum |
| op `link` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `unlink` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `visit` | 3 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `relax` | 0 | 0 | 0 | n/a | n/a |  |  |
| op `cell_update` | 2 | 2 | 1 | 0.50 | 0.67 | merge_intervals, lowest_common_ancestor | levenshtein_distance |
| structure `array` | 21 | 6 | 1 | 0.78 | 0.95 | levenshtein_distance, min_window_substring, trie, linked_list_has_loop, matrix_chain_order, word_break | activity_selection |
| structure `string` | 5 | 0 | 3 | 1.00 | 0.63 |  | levenshtein_distance, is_isomorphic, word_break |
| structure `matrix` | 3 | 2 | 1 | 0.60 | 0.75 | merge_intervals, mst_kruskal | levenshtein_distance |
| structure `map` | 3 | 1 | 0 | 0.75 | 1.00 | hash_table |  |
| structure `set` | 2 | 1 | 0 | 0.67 | 1.00 | is_isomorphic |  |
| structure `linked_list` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 0 | 1 | 0 | 0.00 | n/a | combination_sum |  |
| structure `queue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `tree` | 1 | 0 | 1 | 1.00 | 0.50 |  | lowest_common_ancestor |
| structure `heap` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `graph` | 5 | 1 | 0 | 0.83 | 1.00 | alternate_disjoint_set |  |
| structure `call_tree` | 10 | 2 | 0 | 0.83 | 1.00 | levenshtein_distance, mst_kruskal |  |

Micro-average ops: precision 0.882, recall 0.828 (TP 82, FP 11, FN 17).
Micro-average structures: precision 0.788, recall 0.897 (TP 52, FP 14, FN 6).
Integrity: 1712 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
