# L-01: the 81 C++ cases that timed out in QA

Measured on 2026-12-24 on Linux (WSL2 Ubuntu 26.04, gdb 17.1, g++ 15.2, 16 cores), four cases at a time,
each with `--timeout 60`. "Before" is `3e2c04c`; "after" is `882ffa5` (vectors read by address).
The QA run used a different machine (8 CPUs, g++ 14.2), so these times are not comparable with its report.

**L-01 is not closed.** Every case now exits with the program's own output, but that is not a complete
recording. Line stops needed were counted with gcov.

| | Before | After |
|---|---|---|
| Complete | 14 | 23 |
| Cut off by the 45 s recording budget | 55 | 34 |
| Finished, but incomplete for another reason | 12 | 24 |
| Line events recorded, all cases | 153,727 | 192,410 |

The other gap reasons are limits the recording states, among them: only the first 256 elements of a large
container, a return value of a recursive one-line function, a name declared in two nested scopes.

## Final measurement, `454d267`

Same machine and method, after the review rounds. One run.

| | `882ffa5` | `454d267` |
|---|---|---|
| Exit status and output match the native program | 81 of 81 | 81 of 81 |
| Complete | 23 | 24 |
| Cut off by the 45 s recording budget | 34 | 30 |
| Finished, but incomplete for another reason | 24 | 27 |
| Line events recorded, all cases | 192,410 | 199,691 |

The longest run took 46.8 s. L-01 stays open: 57 of the 81 cases are not recorded completely.

## Frozen candidate, `e077df5`

Same machine and method, four cases at once. One run. The per-case table below keeps the `454d267` column.

| | `454d267` | `e077df5` |
|---|---|---|
| Exit status and output match the native program | 81 of 81 | 81 of 81 |
| Complete | 24 | 23 |
| Cut off by the 45 s recording budget | 30 | 31 |
| Finished, but incomplete for another reason | 27 | 27 |
| Line events recorded, all cases | 199,691 | 199,316 |

The one lost case is CF20C 08_large: alone it completes in 37 s on both commits, and with four cases
running it reached the budget this time. **58 of the 81 cases are not recorded completely.**

Among the 27 that finish, the most common gaps are a return value that was not observed (13 cases), only
the first elements of a large container recorded (5), and a one-line loop no longer recorded turn by
turn (3).

Run again on `9bd184f` (no change to how Linux records): 81 of 81 match, 24 complete, 29 cut off, 28
incomplete for another reason, 201,923 line events, longest 46.3 s. **57 of the 81 cases are not recorded
completely.** Cases near the budget move between runs.

Run once more on `4d24f1b` (one-line methods with a braced loop now report their return value): 81 of 81
match, **25 complete, 33 cut off, 23 incomplete for another reason**, 187,925 line events, longest 46.4 s.
This run recorded 7% fewer lines, and so did the 70 cases whose source the change does not touch, so
the extra cut-offs are run-to-run variation. **56 of the 81 cases are not recorded completely.**

Run once more on `b9b752a`: 81 of 81 match, **25 complete, 35 cut off, 21 incomplete for another
reason**, 184,157 line events, longest 47.0 s. **56 of the 81 cases are not recorded completely.** The
counts move with the machine's speed: `bac52e4` gave 26 complete, and one run of `b9b752a` on a busy
machine gave 21.

## What limits it, and the options

A line step with nothing read costs **0.61 ms over the MI pipe and 0.53 ms from GDB's own Python** (same
machine, a 3,000-step loop). Two things follow for the 34 cases still cut off.

| Stops needed | Cases | Median time per recorded line | What stops them |
|---|---:|---:|---|
| under 10,000 | 21 | 20 ms | reading the program's state at each stop |
| 10,000 to 73,000 | 9 | 17 ms | the same |
| over 73,000 (CF580D, CF979D, LC0037 x2) | 4 | 7 ms | stepping alone would use more than the 45 s budget |

The medians are the 45 s budget divided by the line events recorded, so they include stepping.

| Option | What it could do | Cost and risk |
|---|---|---|
| A. Keep GDB, tune the protocol | At most about 15% of the stepping cost (the gap between the two figures above) | Small; does not close L-01 |
| B. Reuse what the debugger read before, while the bytes behind it are unchanged | Built and measured (below): more lines on pointer-heavy programs, no more complete recordings | Stays sound, because it compares real memory |
| C. Guess what a line can write from its text and read only that | Fast | Misses writes through pointers and aliases, so a recording could claim to be complete while wrong. Rejected |
| D. Record from inside the program (instrument at compile time) | The only option here that could cover the 4 largest cases | A new C++ front-end dependency, a second tracer to keep truthful, and the traced binary is no longer the user's binary |

### Option B, built and measured

The tracer now asks GDB for a field or element again only when the bytes it was decoded from have changed
(`cxx_memo.py`; `ALGOVERSE_CXX_MEMO=off` turns it off, `check` compares every reused answer with a fresh one).

- **Soundness:** 144 recordings (72 programs, two inputs) run in check mode compared 309,198 reused answers
  with fresh ones. None differed, and stdout and exit status matched the runs without reuse.
- **Completeness: no gain.** 23 of the 81 cases record completely with reuse and without it.
- **Cut off by the budget:** 38 without and 34 with, in one pair of runs. An earlier run without reuse also
  gave 34, so the difference is within run-to-run variation and is not claimed.
- **How far a cut-off recording gets:** unchanged for the median case. It grows 1.4 to 2.4 times on the
  linked-list, LRU and trie cases (LC0001, LC0021, LC0023, LC0146, LC0208).

The stop cost that remains is the debugger's step and the tracer's own work per stop. Closing L-01 needs
option D, or a longer limit that the user chooses.

## Per case

| Case | Input | Stops needed | Before: line events | After: line events | After | Final: line events | Final |
|---|---|---:|---:|---:|---|---:|---|
| CF1006F | 08_large | 2,706 | 1,000 | 1,830 | cut off by budget | 1,795 | cut off by budget |
| CF1278D | 08_large | 1,567 | 1,382 | 1,382 | incomplete: unsupported | 1,382 | incomplete: unsupported |
| CF1526C2 | 08_large | 1,020 | 1,019 | 1,019 | complete | 1,019 | complete |
| CF189A | 04_boundary | 32,009 | 5,865 | 7,308 | cut off by budget | 7,141 | cut off by budget |
| CF20C | 07_random | 663 | 568 | 568 | complete | 568 | complete |
| CF20C | 08_large | 2,639 | 449 | 2,249 | complete | 2,249 | complete |
| CF242E | 07_random | 5,596 | 1,337 | 1,599 | cut off by budget | 1,579 | cut off by budget |
| CF242E | 08_large | 25,926 | 766 | 820 | cut off by budget | 804 | cut off by budget |
| CF339A | 08_large | 359 | 259 | 259 | complete | 259 | complete |
| CF380C | 07_random | 1,471 | 1,581 | 1,581 | incomplete: unsupported | 1,581 | incomplete: unsupported |
| CF380C | 08_large | 7,342 | 3,526 | 4,068 | cut off by budget | 3,771 | cut off by budget |
| CF380C-alt | 08_large | 3,769 | 3,215 | 3,215 | incomplete: unsupported | 3,215 | incomplete: unsupported |
| CF427C | 08_large | 1,275 | 368 | 1,235 | complete | 1,235 | complete |
| CF427C-alt | 07_random | 524 | 281 | 467 | complete | 467 | complete |
| CF427C-alt | 08_large | 1,411 | 220 | 1,126 | incomplete: max_events | 1,126 | incomplete: max_events |
| CF431C | 08_large | 19,084 | 8,108 | 9,237 | cut off by budget | 8,430 | cut off by budget |
| CF431C-alt | 07_random | 1,912 | 491 | 1,856 | complete | 1,856 | complete |
| CF431C-alt | 08_large | 31,933 | 182 | 1,278 | cut off by budget | 1,244 | cut off by budget |
| CF449B | 07_random | 590 | 510 | 510 | complete | 510 | complete |
| CF449B | 08_large | 1,822 | 575 | 1,140 | cut off by budget | 1,052 | cut off by budget |
| CF461B | 08_large | 1,385 | 447 | 1,249 | incomplete: max_events | 1,249 | incomplete: max_events |
| CF474F | 07_random | 1,185 | 1,301 | 1,301 | complete | 1,341 | complete |
| CF474F | 08_large | 3,718 | 2,866 | 3,687 | cut off by budget | 3,357 | cut off by budget |
| CF510C | 08_large | 572 | 544 | 544 | complete | 544 | complete |
| CF520B | 04_boundary | 4,000 | 3,748 | 4,000 | incomplete: unsupported | 3,999 | cut off by budget |
| CF520B | 07_random | 2,008 | 2,008 | 2,008 | incomplete: unsupported | 2,008 | incomplete: unsupported |
| CF520B | 08_large | 9,476 | 3,769 | 4,246 | cut off by budget | 3,889 | cut off by budget |
| CF52C | 08_large | 12,480 | 2,976 | 4,386 | cut off by budget | 3,953 | cut off by budget |
| CF580C | 08_large | 1,443 | 396 | 1,362 | complete | 1,362 | complete |
| CF580D | 06_adversarial | 1,855 | 1,282 | 1,849 | complete | 1,849 | complete |
| CF580D | 07_random | 10,176 | 362 | 2,198 | cut off by budget | 2,216 | cut off by budget |
| CF580D | 08_large | 158,265 | 189 | 1,100 | cut off by budget | 1,106 | cut off by budget |
| CF600E | 07_random | 761 | 540 | 736 | incomplete: unsupported | 736 | incomplete: unsupported |
| CF600E | 08_large | 1,923 | 298 | 1,863 | incomplete: unsupported | 1,863 | incomplete: unsupported |
| CF609E | 01_sample | 681 | 547 | 646 | incomplete: unsupported | 646 | incomplete: unsupported |
| CF609E | 02_min | 235 | 225 | 225 | incomplete: unsupported | 225 | incomplete: unsupported |
| CF609E | 03_typical | 515 | 484 | 501 | incomplete: unsupported | 501 | incomplete: unsupported |
| CF609E | 04_boundary | 553 | 499 | 540 | incomplete: unsupported | 540 | incomplete: unsupported |
| CF609E | 05_repeated | 374 | 362 | 362 | incomplete: unsupported | 362 | incomplete: unsupported |
| CF609E | 06_adversarial | 621 | 534 | 604 | incomplete: unsupported | 604 | incomplete: unsupported |
| CF609E | 07_random | 2,223 | 899 | 1,880 | incomplete: max_events, unsupported | 1,880 | incomplete: max_events, unsupported |
| CF609E | 08_large | 5,767 | 1,643 | 2,653 | cut off by budget | 2,591 | cut off by budget |
| CF888E | 08_large | 9,767 | 6,517 | 7,630 | cut off by budget | 7,351 | cut off by budget |
| CF979D | 04_boundary | 9,351 | 9,093 | 9,313 | incomplete: unsupported | 9,313 | incomplete: unsupported |
| CF979D | 07_random | 13,417 | 6,330 | 6,371 | cut off by budget | 9,539 | cut off by budget |
| CF979D | 08_large | 141,436 | 7,650 | 7,612 | cut off by budget | 9,840 | cut off by budget |
| LC0001 | 08_large | 1,909 | 1,169 | 1,181 | cut off by budget | 1,908 | incomplete: unsupported |
| LC0003 | 08_large | 1,875 | 1,874 | 1,874 | incomplete: unsupported | 1,874 | incomplete: unsupported |
| LC0020 | 08_large | 2,709 | 567 | 559 | cut off by budget | 576 | cut off by budget |
| LC0021 | 08_large | 4,105 | 2,483 | 2,473 | cut off by budget | 3,860 | complete |
| LC0023 | 08_large | 5,610 | 3,678 | 3,702 | cut off by budget | 5,609 | incomplete: unsupported |
| LC0037 | 01_sample | 4,378 | 4,328 | 4,328 | incomplete: unsupported | 4,328 | incomplete: unsupported |
| LC0037 | 03_typical | 9,478 | 5,084 | 6,538 | cut off by budget | 6,288 | cut off by budget |
| LC0037 | 05_repeated | 9,065 | 5,152 | 6,491 | cut off by budget | 6,202 | cut off by budget |
| LC0037 | 06_adversarial | 1,526,406 | 5,000 | 6,384 | cut off by budget | 5,997 | cut off by budget |
| LC0037 | 07_random | 86,645 | 4,995 | 6,443 | cut off by budget | 6,067 | cut off by budget |
| LC0037 | 08_large | 4,693 | 4,632 | 4,632 | incomplete: unsupported | 4,632 | incomplete: unsupported |
| LC0049 | 07_random | 398 | 412 | 412 | incomplete: unsupported | 412 | incomplete: unsupported |
| LC0049 | 08_large | 2,381 | 321 | 325 | cut off by budget | 335 | cut off by budget |
| LC0072 | 07_random | 895 | 894 | 894 | complete | 894 | complete |
| LC0072 | 08_large | 5,911 | 260 | 1,802 | cut off by budget | 1,773 | cut off by budget |
| LC0146 | 08_large | 3,781 | 2,420 | 2,369 | cut off by budget | 3,558 | incomplete: unsupported |
| LC0208 | 07_random | 845 | 525 | 516 | cut off by budget | 806 | incomplete: unsupported |
| LC0208 | 08_large | 4,268 | 359 | 356 | cut off by budget | 954 | cut off by budget |
| LC0210 | 08_large | 669 | 627 | 627 | complete | 627 | complete |
| LC0226 | 08_large | 2,424 | 2,232 | 2,232 | complete | 2,232 | complete |
| LC0295 | 08_large | 1,295 | 1,294 | 1,294 | complete | 1,294 | complete |
| LC0312 | 08_large | 18,805 | 789 | 2,668 | cut off by budget | 2,642 | cut off by budget |
| LC0315 | 08_large | 3,429 | 3,123 | 3,123 | incomplete: unsupported | 3,123 | incomplete: unsupported |
| LC0315-alt | 08_large | 7,486 | 1,735 | 2,203 | cut off by budget | 2,094 | cut off by budget |
| LC0684 | 08_large | 2,011 | 1,808 | 1,808 | incomplete: unsupported | 1,808 | incomplete: unsupported |
| LC0739 | 08_large | 2,740 | 2,737 | 2,737 | complete | 2,737 | complete |
| LC0743 | 07_random | 461 | 406 | 406 | complete | 406 | complete |
| LC0743 | 08_large | 1,641 | 743 | 1,441 | complete | 1,441 | complete |
| LC0847 | 03_typical | 444 | 417 | 417 | complete | 417 | complete |
| LC0847 | 06_adversarial | 1,550 | 319 | 1,443 | complete | 1,443 | complete |
| LC0847 | 07_random | 5,150 | 102 | 863 | cut off by budget | 919 | cut off by budget |
| LC0847 | 08_large | 25,302 | 98 | 700 | cut off by budget | 732 | cut off by budget |
| LC0994 | 08_large | 3,062 | 1,731 | 3,060 | complete | 3,060 | complete |
| LC1192 | 08_large | 522 | 489 | 489 | complete | 489 | complete |
| LC1584 | 08_large | 4,008 | 3,713 | 4,007 | incomplete: unsupported | 4,007 | incomplete: unsupported |
