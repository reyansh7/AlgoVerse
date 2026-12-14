# Troubleshooting

Start with `algoverse doctor`: it lists each compiler and debugger, its version and where it was
found.

| Symptom | Cause and fix |
|---|---|
| A compiler or debugger is reported missing | Install it, put it on `PATH`, or set `ALGOVERSE_TOOLCHAIN_DIR`. |
| A C++ recording is incomplete for maps or sets | An old GDB (for example MinGW.org's 7.6) cannot read them. Install w64devkit or MSYS2 and check `algoverse doctor`. |
| `no main function was found` | C++ and Java need a `main` that calls your method. |
| The run waits before compiling | It is reading piped input to the end. Use `--input FILE`, or redirect from the null device. |
| The recording says it is incomplete | A `gap` names what was not recorded: a container past 256 elements, a type that cannot be read, a limit. See [LANGUAGE_SUPPORT.md](../LANGUAGE_SUPPORT.md). |
| C++ takes a long time on Windows | GDB on Windows answers slowly. Use small inputs, or run under Linux or WSL2. |
| C++ does not work on macOS | There is no usable GDB there. |
| A path with `%` or `"` is refused for TypeScript on Windows | `tsc` is a `.cmd` file and `cmd.exe` would change the argument. Move or rename the file. |
| No browser should open | `--no-open`, or `ALGOVERSE_OPEN=0`. |
| The browser did not open | Run with `--save rec.avtrace`, then `algoverse open rec.avtrace`, or export HTML. |
| `algoverse` is not found after install | Use `python -m algoverse`, or add Python's scripts directory to `PATH`. |

To report a problem, include the output of `algoverse doctor --json` and the smallest program that
shows it. Do not post a recording without reading it: it contains the values your program held.
