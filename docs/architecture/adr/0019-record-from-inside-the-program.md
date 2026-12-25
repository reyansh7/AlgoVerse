# ADR-0019: Record C++ and Java from inside the program

**Status:** Proposed. Capture speed is measured; the go/no-go conditions below are not yet all met.

## Context

The C++ adapter drives GDB and stops at each source line. The Java adapter drives the JVM's debugger
(JDI). Both pay a round trip for every stop and for every value read.

- Of the 81 C++ programs that timed out in QA, 56 are still not recorded completely. A line step costs
  about 0.6 ms, and reading the program's state costs 17 to 20 ms per line
  ([census](../../reports/L01_CPP_CENSUS.md)).
- All 8 Java census programs are still cut off ([census](../../reports/L02_JAVA_CENSUS.md)).
- A debugger stops at lines, so what happens inside one line has to be worked out from the source text.
  That is where the one-line loop rules, the missing return values and `g = 100; lam(1);` being
  attributed to the lambda come from.
- A debugger cannot tell memory the program never set from memory it did, so unset struct members and
  array elements are recorded as numbers.
- A constructor with only an initialiser list may not appear as a call.

## Decision

Record from inside the program. The debugger stays for C, Rust and platforms the recorder does not
cover.

**C++ (x86-64).** Compile the user's files to assembly and add a call to the recorder at each statement
boundary (`.loc`, which carries line and column) and before each return. At each call the recorder logs
only the bytes of globals, live stack and heap blocks that changed. A separate step decodes that log,
using the program's DWARF information, into the same IR v1 events. Which bytes the program has set comes
from the compiler's memory-access instrumentation (`-fsanitize=thread`, linked against our own handlers,
not the thread sanitizer). A value that cannot be shown to be set is recorded as `opaque`.

**Java.** Add the same kind of calls to the program's bytecode with a `java.lang.instrument` agent: line
numbers, local, field and array stores, method entry and exit, exceptions.

**Python** already records from inside the program and does not change.

## Measured

Capture only, nothing decoded. Every run below gave the same stdout, stderr and exit status as the
plain program.

C++, GCC 16.2 on Windows and GCC 15.2 on Linux, against about 0.2 s and 0.003 s plain:

| Census case | Statement stops | Windows | Linux |
|---|---:|---:|---:|
| CF580D 08_large | 504 thousand | 4.0 s | 2.6 s |
| CF979D 08_large | 302 thousand | 8.0 s | 6.7 s |
| CF242E 08_large | 158 thousand | 0.5 s | 0.1 s |
| LC0208 08_large | 10 thousand | 0.3 s | under 0.1 s |
| LC0037 06 | 4.8 million | 5.1 s | 1.4 s |

For scale, the GDB adapter records about 1,100 lines of CF580D 08_large and 6,000 of LC0037 06 in its
45 s budget.

Java, JDK 25 on Linux, using `java.lang.classfile`: the six cut-off cases tried (8 thousand to 291
thousand records) each took 0.11 to 0.14 s.

## Consequences

- Speed stops being what limits a recording. What limits it becomes how many steps can be decoded,
  stored and shown, which needs a stated cap and an honest gap beyond it.
- The traced binary is not the user's binary. It must be shown, program by program, to behave the same.
- Two new pieces to keep truthful: the recorder and the decoder. The GDB adapter remains for C, so the
  C++ paths through it can only be removed once the recorder covers them.
- `java.lang.classfile` exists from JDK 24. AlgoVerse promises no minimum JDK today, and JDK 21 is in
  wide use. **Open, the maintainer's decision:** (a) require JDK 24 or newer for the fast Java recorder
  and keep the JDI adapter for older ones, (b) require JDK 24 or newer and remove the JDI adapter, or
  (c) bundle the ASM library, a new dependency, and have one recorder on every JDK.

## Go or no-go for the C++ recorder

Drop it if it changes stdout or exit status, or if decoding alone exceeds the recording budget for
programs under 20,000 stops. Before it replaces the GDB adapter for C++:

- exceptions through recorded frames, `longjmp`, threads, stack overflow, a crash part-way, `cin` into a
  struct member and vector reallocation behave as untraced, and are recorded or named as a gap;
- its events agree with the GDB adapter's on every CP72 run that adapter records completely, with each
  difference explained;
- unset memory, the constructor case and the lambda attribution case are recorded correctly.

Not yet measured: decode time, trace size, and how large a recording Studio can load.

## Alternatives

- **Tune the debugger protocol.** At most about 15% of the stepping cost.
- **Reuse earlier reads while the bytes are unchanged.** Built (`cxx_memo.py`). No more recordings
  complete.
- **Read only what a line's text can write.** Misses writes through pointers. Rejected: a recording
  could say complete while wrong.
- **Run the reading code inside GDB (its Python).** The GDB shipped for Windows (w64devkit) has no
  Python, and stepping would still cost about 0.5 ms a line.
- **Instrument the source with a C++ front end.** A large new dependency, and a second reading of the
  language that can disagree with the compiler's.
