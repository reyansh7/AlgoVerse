# AlgoVerse C++ Trace SDK

Educational wrappers that emit the **same Trace IR** as Python/Java.

## Approach

Runtime wrappers (`algoverse::Vec`, `algoverse::Stack`, …) + header-only JSON emit.
Not a full Clang AST rewrite of arbitrary C++.

## Build example

```bash
cd sdk/cpp/examples
g++ -I../include -std=c++17 bubble.cpp -o bubble
./bubble
```

Validate with `@algoverse/trace` / `algoverse` CLI against the produced `.trace.json`.

## Languages

Python · **C++** · Java — visualization stack is language-independent.
