# Release ledger

Uncommitted work on `architecture/v1`. Not published. The goal is not complete.

## Proven this session

Heap extraction, on a real trace of an unseen `take` program (`[3,2,1,5,6,4]`, k = 2):

- The list is a list until `heapq.heapify`. Studio step 14 of 18 says `Set slot 5 to -4` and the panel is `List`, values `-3 -2 -1 -5 -6 -4`.
- The first pop is `Extract -6 from the min-heap` (the head when the call began). It is not `Remove -1`.
- The second pop is `Extract -5 from the min-heap`. Four values remain: `-4 -3 -2 -1`.
- The last step stays on `return ans` and says `Finished · take returns 5`. The title is `Take · Replay`.
- Bundle checked in the page: `index-CZSanQlY.js`. Session `f20636fa-88de-402c-9396-ed294f7f5621` on `http://127.0.0.1:61484`.

Root cause of the missing second pop: the Python call callback returned `sys.monitoring.DISABLE` for a library call. That disables the call instruction, so a loop records only the first `heappop` and never diffs the later list edit.

Checks: `packages/trace` heap and comparison tests passed. `sdk/python` `tests_gate/test_repeated_library_call.py` passed (2). `node scripts/check-no-algorithm-branching.mjs` passed before the entry-selection edit.

Step story, on the same trace, bundle `index-B-gnCAeD.js`, session `3a20ebd5-d5d6-4a5c-893f-cb1f04468569`:

- Step 16: `Extract -6 from the min-heap`, line `ans = -heapq.heappop(nums)`, changes `ans 0 → 6`, `len(nums) 6 → 5`, evaluation `-(-6) = 6`. No return is shown yet.
- Step 17: `Extract -5`, `ans 6 → 5`, `len(nums) 5 → 4`, `-(-5) = 5`.
- Step 18: `Finished · take returns 5`, code stays on `return ans`, and the result chip stays. Locals leaving scope are not listed as deletions.
- Step 13, still a list, does not show the later return.

C++ and Java indexed comparisons, engine on the real `first_repeat` / `firstRepeat` traces:

- Both languages compare `'a'=='b'` false, `'b'=='c'` false, `'c'=='c'` true, return 2, then `'x'=='y'` and `'y'=='z'` false, return -1.
- The match step's scene contains only the check mark between the two `c`s.
- C++ in Studio on `index-B-gnCAeD.js`, session `ee318ce7-25b9-47db-87e1-b6fa21612db7`: step 4 of 9 is that match, code line 6, about 164 fps. The last step is `Finished · first_repeat returns -1` on `return -1`.
- Java `main` was recorded as returning the string `"void"`, which replaced the real result. A void return is now recorded as no value. Re-traced and opened on `index-B-gnCAeD.js`, hub `http://127.0.0.1:55153`, session `e8eacb48-7168-4e0c-b482-8311f220bfd6`. Step 9 of 9 is `Finished · firstRepeat returns -1` on `return -1`. The match step shows only the check mark.

Java native collections, real trace of an unseen `Cols` program (ArrayList, PriorityQueue, HashMap, ArrayDeque, LinkedList, HashSet). Printed `25`, which is `1+3+9+5+6+1`.

- A whole-list snapshot used to name the last remaining slot. `pq.add(1)` onto `[4]` was narrated as inserting `4`, and `poll` was `Delete a value`. The sentence now comes from the one value whose count changed. `poll` of `[1,4,7]` is `Extract 1 from the min-heap` because `1` was the head. `addFirst(5)` onto `[8]` is `Insert 5 at position 0`. `m.put("k", 9)` is `Insert "k" = 9`.
- The recorded runtime type `java.util.PriorityQueue` makes that list a heap. `HashSet` and `TreeSet` are sets. This is the same evidence as a native call, not an algorithm name.
- Structures past the old four-panel cap stay on stage as a compact row. The finished scene keeps the heap, the map, the set, and the three lists.
- Studio on `index-CTQltCar.js`, hub `http://127.0.0.1:55153`, session `18bc5aa9-4b86-4e07-931b-eb9ee0827a5e`. Step 8 of 20: `Insert 1 into the min-heap`. Step 10: `Extract 1 from the min-heap` on `int taken = pq.poll();`, `len(pq) 3 → 2`, heap shows `4` and `7`. Step 15: `Insert 5 at position 0`. Step 20: `Finished · run returns 25`.

Checks: `packages/trace` IR tests, 82 passed, including the new collection test and the packer test. `node scripts/check-no-algorithm-branching.mjs` passed (101 files, the same 2 allowlisted exceptions).

C++ STL, real trace of an unseen `run` (`%TEMP%\av-stl\stl2.avtrace`). Printed `36`, which is `7+3+1+5+9+11`. The debugger stops at the start of a line, so the snapshot now includes names from the line that just finished, and a `priority_queue` push or pop is recorded before that snapshot. `deque` is read from its block iterators. `map` and `set` are read from the red-black tree node (`_M_storage`), with no inferior call.

- Studio rebuilt to `index-ChBIY9D4.js` and opened on `http://127.0.0.1:58055`, session `7425400b-0b99-4554-9b96-bdbcf036c92c`. The page script is that bundle. The title is `Main · Replay` because the first frame is `main`.
- Step 12 of 22: `Insert 7 into the max-heap`. The heap cells are `7`, `1`, `4`.
- Step 13 of 22: `Extract 7 from the max-heap`. The heap cells are `4` and `1`.
- Step 16 of 22: `Insert 5 at position 0`. `vector<bool>` cells are `1`, `0`, `1`. The deque is a count chip, `List · d · 2`, because the heap and the bit vector occupy the drawn slots. The values `5` and `8` are in the trace and are not drawn as cells.
- Step 18 of 22: `Insert 2 = 9`. The map chip reads `Map · m · 1`.
- Step 20 of 22: `Insert 11`. The set chip reads `Set · s · 1`.
- Step 22 of 22: `Finished · run returns 36`, and the story row keeps `run returns 36`.

`node scripts/check-no-algorithm-branching.mjs` was run again after the heap-orientation and sentence edits. It passed: 101 files, the same 2 allowlisted exceptions. The full IR suite was not re-run after those sentence edits. The collection test and the max-heap test had already passed.

Java `TreeMap`, `TreeSet`, and `ArrayDeque` removal, real trace of an unseen `run` (`%TEMP%\av-trees\trees.avtrace`). Printed `17`, which is `5+9+3`.

- `m.put(2, 9)` then `m.put(1, 4)` then `m.remove(1)`: `Insert 2 = 9`, `Insert 1 = 4`, `Delete 1`. After the deletion the map cell is key `2`, value `9`.
- `s.add(11)`, `s.remove(11)`, `s.add(3)`: `Insert 11`, `Delete 11`, `Insert 3`. A set member is not given a position.
- `d.addLast(8)`, `d.addFirst(5)`, `d.removeFirst()`: `Insert 8 at position 0`, `Insert 5 at position 0`, `Delete 5`. The remaining deque cell is `8`.
- Studio rebuilt to `index-1zwxlySb.js` and opened on the same hub, session `4c6a5a06-06c5-46c7-a9c4-573baff53059`. The page script is that bundle. Step 14 of 14 is `Finished · run returns 17`. The title is `Main · Replay`.

A C++ deque whose block holds four ints, a `std::list`, an `unordered_map`, and an `unordered_set` are read from their node fields on a real trace of an unseen `run` (`%TEMP%\av-more\more.avtrace`). Printed `26`, which is `9+5+5+4+3`. The fifth deque element is past the first block.

- Deque: `Insert 5 at position 4`, then `Insert 9 at position 0`. The recorded sequence is `9 1 2 3 4 5`.
- List: `Insert 8 at position 0`, `Insert 5 at position 0`, `Delete 8`.
- Unordered map: `Insert 2 = 9`, `Delete 2`, `Insert 1 = 4`. The later subscript is `Read 1 = 4`.
- Unordered set: `Insert 11`, `Delete 11`, `Insert 3`.
- The last engine step is `Finished · run returns 26`. Studio bundle `index-IPop_x-z.js`, hub `http://127.0.0.1:58055`, session `d19dff6f-5afa-43f4-9abe-0e41fd707cc2`. Step 7 of 22 is `Insert 5 at position 4` with cells `1 2 3 4 5`. Step 8 is `Insert 9 at position 0` and the cells are `9 1 2 3 4 5`. Step 15 is `Delete 2`. Step 19 is `Delete 11`. Step 22 is `Finished · run returns 26`, with the map cell `1 = 4`, the set cell `3`, and the list cell `5`.

A later `and` / `&&` operand is reported only when the recorded values show every earlier operand held. `gate.py` printed `0 0`. `miss` returned 0, so `touch` did not append. Studio bundle `index-N3L-Nk7r.js`, session `2d4335ae-df58-49c2-89f3-3140c02d0d16`: step 3 of 4 is `Compare nums[i] == target: 4 == 4 — true`, and step 4 is `Finished · hit returns 0`. The page does not contain `1 == 1`. The comparison tests, including that case, passed (12), and the IR scene tests passed (31 of the combined 43).

## Not proven

The step inspector is still one sentence plus the changed bindings. There is no variable history, watch list, call-frame picker, or condition breakdown beyond the comparison sentence.

`std::unordered_map` and `std::unordered_set` are read for integer keys. A hash node that caches its hash code is not separately traced. The deque removal sentence is `Delete 5`; it does not say that `5` was the front.

The 174-row suite is a smoke test, not semantic validation. The 150-implementation benchmark, overhead measurement, keyboard input, offline HTML, security, endurance, and a clean install are not re-verified on this build.

A one-cell `Text` panel can still be drawn beside a Python heap. A small heap does not fill the stage.
