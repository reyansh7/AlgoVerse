# AlgoVerse Java Trace SDK

Educational wrappers (`Trace`, `AvList`, …) that emit the **same Trace IR** as Python/C++.

## Approach

Thin wrappers + JSON emit. Optional future: Java agent hooking only these types.
Not full arbitrary-JVM tracing.

## Run example

```bash
cd sdk/java
javac -d out src/main/java/dev/algoverse/*.java examples/BubbleSort.java
java -cp out BubbleSort
```

## Languages

Python · C++ · **Java** — one visualization stack.
