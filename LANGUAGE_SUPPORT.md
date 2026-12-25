# Language support

One rule for every language: a value the tracer cannot read is named in a `gap`
event and the recording says `complete: false`. It is never guessed. Python may also
shorten a very large value and mark it `trunc` (see below); that alone does not make a recording
incomplete.

Checked on Windows with GCC and, with GCC 16, a Python-enabled GDB, and on
Ubuntu (GCC 15, GDB 17) for Python, Java, C and C++. On macOS the Python and Java
tests run in CI; C and C++ tracing is not available there (no usable GDB).

| Language | Level | What is checked |
|---|---|---|
| Python | Supported | Unit and gate tests, 20 truth programs, 95 benchmark programs |
| Java | Supported | Unit tests, 20 truth programs, 78 benchmark programs |
| C++ | Supported, with named gaps; slow on Windows | Unit tests, 20 truth programs, 77 benchmark programs (1 incomplete on Linux) |
| JavaScript, TypeScript, C | Experimental | Unit, conformance and value-capture tests. No truth or benchmark programs |
| Rust, Go, C# | Experimental | Conformance tests and one value-capture test each |

At a terminal, `algoverse run` prints a notice for an experimental language. The rule above (a value is never
guessed) has not been verified for them.

## What is recorded

**Python.** Numbers, strings, bytes, lists, tuples, dicts, sets, deques,
`defaultdict`, `OrderedDict`, `Counter`, `array.array`, `bytearray`, named
tuples, objects (including `__slots__`).
Of a container with more than 1,000 items, only the first 1,000 are in its first
record, marked `trunc`; later changes anywhere in it are recorded, and the
recording is still `complete: true`. Studio shows such a container with "+ more".
Strings over 200 characters and structures nested more than three deep are
shortened the same way.
Gaps: `complex`, `Decimal`, `Fraction`, `memoryview`, subclasses of containers,
subclasses of scalars that carry their own attributes.

**Java.** Primitives, boxed values, enums, strings, `StringBuilder`, arrays,
collections, `BitSet`, map entries, `Optional` and its primitive forms (as a list
of zero or one items), objects and statics.
Iterators, lambdas, streams and I/O objects are not values and are not recorded.
Collections and arrays past 256 elements are reported as a gap.

**Which C/C++ compiler is used.** GCC is preferred, newest first. Clang is used
only when no GCC works, and tracing it is not verified. Set `ALGOVERSE_CXX` or
`ALGOVERSE_CC` to choose. On Windows the traced program is linked statically, so
it does not load another toolchain's DLLs from `PATH`.

**C++.** Scalars, arrays, strings, standard containers, objects held by value,
reference or pointer, smart pointers, globals, `std::array`, `std::tuple`,
`std::multiset`, `std::optional`, `std::bitset`.
Gaps: a class returned by value, `std::variant`, `std::multimap`, pointers to
scalars, a base-class pointer to a local object, a `vector` of a struct, a
`vector<bool>` captured by a lambda, and a return value of a function whose whole
body is on one line when the debugger cannot report it (several functions on one
line, or a braced struct).

**JavaScript and TypeScript.** Primitives, `bigint`, arrays (nested), plain
objects, class instances, `Map`, `Set`, typed arrays.
Gaps: private fields, `Date`, `WeakMap`, `WeakSet`, `ArrayBuffer`, `Proxy`,
accessor properties, symbols, more than 2000 objects or 1000 items.
Functions, promises, generators, regular expressions and streams show only
their type name; this does not mark the trace incomplete.

**C.** Scalars, arrays, strings, structs reached through pointers.
Gaps: unions, pointers to scalars.

**Rust.** Integers, `bool`, `char`, floats, fixed arrays, `Vec` and slices of
16-bit or wider numbers, some `HashMap`s. Everything else is a gap, including
structs, enums, tuples, `String`, nested `Vec`, `Vec<bool>` and the other
standard collections.

**Go.** Numbers, `bool`, strings, flat slices, arrays and maps of those, nil
pointers. Structs, non-nil pointers and nested slices are gaps.
**Known wrong value:** a slice changed by a library call such as `sort.Ints` can
still show its earlier order, without a gap.

**C#.** Integers, floats, `bool`, simple strings, `null`, lists and arrays of
integers, dictionaries. Objects and other types are gaps. A method written on a single line records
its calls but no values, without a gap; method arguments are recorded as locals, not as arguments.

## Program output (the Output tab)

Studio's Output tab shows what the program printed to stdout and stderr over the **whole run**; it
is not tied to the current step. The recording keeps it as `x-io` events (see the
[IR spec](docs/architecture/ir-v1/README.md)). Each stream is kept up to 256 KiB; beyond that the
text is cut, the recording gets a `max_bytes` gap and is marked incomplete.

| Language | Output recorded |
|---|---|
| Python, Java, C++ | Yes. Checked: the terminal bytes and the exit status are identical to the untraced program |
| C, Rust | The same adapter code as C++; not separately tested |
| JavaScript, TypeScript, Go, C# | No |

Not copied: Python output written below `sys.stdout` (`os.write(1, ...)`, a child process), and a Java
run on an interactive terminal (a `diag` says so). Bytes that are not valid UTF-8 are replaced and
marked `lossy`.

## Known limits

- **C and C++ memory:** memory that was allocated but not yet written is shown
  as the bytes it holds. After `free` or `delete` on a line, that object keeps
  its last recorded values. Memory released any other way (a destructor of a
  smart pointer, a custom allocator) is not detected.
- **C and C++ scalars:** a variable that no line has written yet is shown as
  `null`, not as whatever is on the stack. A struct member or an array element the
  program never set is different: it shows what the memory holds, and an unset
  array of pointers can be drawn as objects that do not exist.
- **C++ constructors:** one that has only an initialiser list gets no breakpoint of
  its own. It is recorded as a call only where stepping happens to enter it, so some
  constructions show no call (the objects themselves are still recorded).
- **C++ pairs inside containers** (`vector<pair<int,int>>`) of plain values are
  recorded as the text `"first, second"`, which Studio reads as a weighted edge.
- **Python recursion:** on CPython 3.12 and later the program reaches the same depth
  and fails the same way as untraced, also under a limit it set itself. Inside a traced
  script, `sys.getrecursionlimit()` reads 50 higher, the room the tracer uses. On
  CPython 3.11 the limit is not enforced exactly: a program can recurse up to about
  50 calls deeper than untraced, and one that sets the limit itself and then exceeds
  it stops about ten frames earlier and the recording is incomplete.
- **Python lifetime:** a `__del__` that runs
  while the tracer releases its object is not recorded and marks the trace
  incomplete.
- **Python speed on large linked structures:** every line re-reads everything
  reachable, so a 3000-node list takes about 10 s.
- **JavaScript and TypeScript:** a read of a `Proxy` is skipped, never performed.
- **Go:** the program's output is shown after it ends, not live.
- **Rust:** a panic is recorded as a normal return with exit status 101.
- **JavaScript and TypeScript async code:** a resumed `async` function appears as
  a new call, and the trace is marked incomplete.
- **C#:** `Console.Error` is kept on stderr; text written through
  `Console.OpenStandardError()` is not separated from stdout.
- **C and C++ on Windows:** with the bundled compiler an uncaught exception ends
  the program with "Illegal instruction" and no message, traced or not.
- **JavaScript and TypeScript crash reports:** the stack Node prints for an
  uncaught error can differ in the line numbers of Node's own loader frames,
  because the traced program runs with the inspector attached.
- **Processes the program starts:** on Windows, anything the program leaves
  running is stopped when the run ends. Untraced, it would keep running.
- **Ending a run:** timeout, Ctrl-C, terminate and killing `algoverse run` stop
  the traced program. Verified on Windows for all nine languages (terminate is
  Ctrl-Break there) and on Ubuntu for Python, C, C++ and Java only. Not run on
  macOS.
- **Redirected input:** for JavaScript, TypeScript, C, C++, Rust, Go, Java and
  C#, input piped to `algoverse run` is read to its end before the program
  starts. A pipe that is never closed keeps the run waiting, with a notice on
  stderr. Use `--input FILE` or redirect from the null device.
- **C and C++ linking on Windows:** the traced program is linked statically. Your
  own dynamically linked build of the same source can end differently: on MSYS2
  an uncaught exception exits 3 when static and 0xC0000409 when dynamic.
- **C++ exceptions on Windows:** Windows skips a program's unhandled-exception
  filter under a debugger, so the tracer resumes an uncaught libgcc throw as the
  MinGW runtime's own filter does. A program that installs its own filter is
  treated as if it used the runtime's.
- **Windows batch tools:** when a tool is a `.cmd` or `.bat` file (npm's `tsc`),
  a path containing `%` or `"`, or `& | < > ^` without a space, is refused
  because `cmd.exe` would not pass it on unchanged.
- **Arguments with a double quote (C, C++, Rust on Windows):** when input is not typed at
  a terminal, GDB on Windows cannot pass such an argument faithfully, so the run is refused.
- **`--timeout` with a debugger:** the limit is checked between debugger steps, so a single long
  step can overrun it by up to 15 s.
- **Speed:** median per program on the benchmark sets is under 0.2 s (Python),
  1.1 to 1.5 s (Java), and for C++ about 1.5 s on Linux and 4 to 5 s on Windows.
  The 3 s target is not met for C++ on Windows. Other languages have not been
  measured.
- **C++ on Windows records every step, and each costs time.** The debugger pauses at every line, and
  each pause takes about 13 to 21 ms here: a program with 394 events took about 5 s, and one with
  1,721 events took about 36 s (measured on the development machine). Steps are not skipped to save
  time, because a shorter recording would be a different recording. Expect a program of more than
  about 100 steps to miss 3 s. Linux is faster (about 1.5 s median on the benchmark set).
- **Uninitialized C and C++ variables show real leftovers.** As said above, a scalar is `null` until
  a line has run. After the line that declares a variable but never assigns it (`int lo, hi;`) has run,
  it is recorded with whatever the memory holds, which can differ from one run to the next
  (observed: the same traced program gave 32758 in some runs and 32759 in others, with the old and
  the new code alike).
