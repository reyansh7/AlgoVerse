# AlgoVerse roadmap

Status of AlgoVerse as of the beta **`0.2.0b2`**. (`0.2.0b1` is the release on [PyPI](https://pypi.org/project/algoverse/) until `0.2.0b2` is published.)
Four labels are used:

- **Released**: in `0.2.0b2`. "Beta" means it works for the benchmark programs and has had less use
  than a stable release.
- **Experimental**: shipped in `0.2.0b2`, but may be wrong or incomplete.
- **In development**: being built on a development branch. **Not in any release.**
- **Planned**: wanted, not started. No date, and no promise.

## Released (beta)

| Capability | Notes |
|---|---|
| Distribution on PyPI | `pip install algoverse`; no runtime dependencies |
| Python, Java and C++ tracing | Python 3.11 or newer; Java with a JDK; C++ with `g++` and `gdb` on Windows and Linux, with [named gaps](../LANGUAGE_SUPPORT.md) |
| Execution IR v1 recordings (`.avtrace`) | [Specification](architecture/ir-v1/README.md) |
| Studio viewer | Bundled in the wheel; recognises arrays, trees, graphs, linked lists, stacks, heaps and tables from recorded data |
| Output tab | stdout and stderr of the whole run, up to 256 KiB per stream |
| Offline HTML export | One self-contained file |
| Honest gaps | A value that could not be read is a `gap`, and the recording is marked incomplete |

## Experimental

JavaScript, TypeScript, C, Rust, Go and C# tracers. They are tested but have no ground-truth
benchmark programs; see [LANGUAGE_SUPPORT.md](../LANGUAGE_SUPPORT.md).

## In development (unreleased)

| Capability | Status |
|---|---|
| More precise semantic engine (what each step means) | On a development branch; not verified |
| Detailed step planning | On a development branch; not verified |
| Universal pointer and range animations | On a development branch; not verified |

Nothing marked in development here should be assumed to work in `0.2.0b2`. New screenshots and demonstration recordings
will be added to the README only after this work is independently verified.

## Planned

- Production support for more languages
- Cross-language differential debugging
- Automatic failure localization
- Empirical complexity analysis
- IDE extensions
- GIF or video export

## Not planned

- Visualizing arbitrary code with no recording behind it. Every picture comes from an observed
  execution.
- Branching on algorithm names in the engine. Structures are recognised from the shape of the data.

## Older planning documents

The earlier design documents under `docs/` (`MASTER_SPEC.md`, `MIGRATION.md`, `SPRINT2.md`,
`SPRINT3.md`) describe the pre-0.2 Trace v0.x design and are kept for history. The current
architecture is in [ARCHITECTURE.md](ARCHITECTURE.md) and [architecture/](architecture/README.md).
