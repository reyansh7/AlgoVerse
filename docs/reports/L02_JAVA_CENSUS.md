# L-02: the Java traced timeouts

The 8 CP72 Java cases that the QA report killed at the 60 s traced timeout, on Linux (Java 25, 16 cores, 2 cases at once, `--timeout 60`).
All 8 now exit 0 with the native program's output and say `complete: false`.
**L-02 is not closed: all 8 recordings are still cut off by the recording budget.**

The change: a debugger round trip costs far more than the read it carries, so the tracer now asks, several at a time, for what its last look read.
The walk and the recording are unchanged: on the smallest input of all 72 CP72 Java programs the old and new tracers give the same events (run header aside).

| Case | Line events before | After | Gain | Line stops the C++ solution needs | Complete | Final, `454d267` | `e077df5` |
|---|---:|---:|---:|---:|---|---:|---:|
| CF20C 08_large | 1,566 | 3,550 | 2.3x | 2,639 | no | 3,412 | 3,409 |
| CF242E 08_large | 1,477 | 3,429 | 2.3x | 25,926 | no | 3,268 | 3,285 |
| CF431C 08_large | 2,577 | 7,213 | 2.8x | 19,084 | no | 7,351 | 7,315 |
| CF580D 07_random | 2,248 | 5,741 | 2.6x | 10,176 | no | 5,735 | 5,701 |
| CF580D 08_large | 1,091 | 4,088 | 3.7x | 158,265 | no | 4,079 | 4,004 |
| CF979D 08_large | 6,039 | 8,397 | 1.4x | 141,436 | no | 8,259 | 8,255 |
| LC0023 08_large | 1,895 | 3,155 | 1.7x | 5,610 | no | 3,120 | 3,021 |
| LC0847 08_large | 4,098 | 6,950 | 1.7x | 25,302 | no | 6,946 | 6,736 |

The C++ column is only a size guide: the Java solutions are different source files.

The `454d267` column is one run on that tree: all 8 exit 0 with the native output and are still cut off.

The `e077df5` column is one later run on the frozen candidate: all 8 again exit 0 with the native output and
are cut off.

## What else keeps these recordings incomplete

On `e077df5`, only CF431C and LC0023 are held back by the budget alone. The other six also have a gap
from a cap:

- only the first 128 arrays of a large nested array are read at one stop (CF20C, CF242E, CF580D x2,
  CF979D, LC0847);
- only the first 256 elements of larger containers are recorded (CF580D 08_large, LC0847);
- later statements or loop turns sharing one line were not recorded one by one (CF242E).
