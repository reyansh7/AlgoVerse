| type | TP | FP | FN | precision | recall | false positives | false negatives |
|---|---|---|---|---|---|---|---|
| op `swap` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| op `compare` | 16 | 2 | 8 | 0.89 | 0.67 | pigeonhole_sort, min_window_substring | rabin_karp, levenshtein_distance, fenwick_tree, fractional_knapsack, matrix_chain_order, trapped_water, word_break, knapsack |
| op `read` | 28 | 0 | 3 | 1.00 | 0.90 |  | matrix_chain_order, word_break, knapsack |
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
| op `cell_update` | 1 | 2 | 2 | 0.33 | 0.33 | merge_intervals, lowest_common_ancestor | levenshtein_distance, matrix_chain_order |
| structure `array` | 21 | 5 | 1 | 0.81 | 0.95 | levenshtein_distance, min_window_substring, trie, linked_list_has_loop, word_break | activity_selection |
| structure `string` | 5 | 0 | 3 | 1.00 | 0.63 |  | levenshtein_distance, is_isomorphic, word_break |
| structure `matrix` | 2 | 2 | 2 | 0.50 | 0.50 | merge_intervals, mst_kruskal | levenshtein_distance, matrix_chain_order |
| structure `map` | 3 | 1 | 0 | 0.75 | 1.00 | hash_table |  |
| structure `set` | 2 | 1 | 0 | 0.67 | 1.00 | is_isomorphic |  |
| structure `linked_list` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `stack` | 0 | 1 | 0 | 0.00 | n/a | combination_sum |  |
| structure `queue` | 1 | 0 | 0 | 1.00 | 1.00 |  |  |
| structure `tree` | 0 | 0 | 2 | n/a | 0.00 |  | trie, lowest_common_ancestor |
| structure `heap` | 0 | 0 | 0 | n/a | n/a |  |  |
| structure `graph` | 5 | 1 | 0 | 0.83 | 1.00 | alternate_disjoint_set |  |
| structure `call_tree` | 10 | 3 | 0 | 0.77 | 1.00 | levenshtein_distance, mst_kruskal, matrix_chain_order |  |

Micro-average ops: precision 0.876, recall 0.788 (TP 78, FP 11, FN 21).
Micro-average structures: precision 0.781, recall 0.862 (TP 50, FP 14, FN 8).
Integrity: 1538 ops, 0 stamped observed, 0 with a basis stronger than their evidence, 0 without resolvable evidence.
