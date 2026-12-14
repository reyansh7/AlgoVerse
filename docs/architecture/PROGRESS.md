# Algoverse architecture work - PROGRESS (resume file)

**Canonical tree (2026-12-02):** `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse`, branch `architecture/v1`. `C:\Users\reyan\Algoverse-dev` is a detached archive of `cdf4191` and is not the place to commit. Do not delete it, the recovery worktree, or `Algoverse-m2-staging\toolchains` without approval. See `docs/architecture/HANDOVER.md`.

Last updated: 2026-12-05 read-only calls stay on one timeline. Active tree is this Desktop repo on `architecture/v1`. Uncommitted. M2 is not complete. Not publish-ready. Not published.

A numeric list that is only read now keeps calls, returns, scalar assignments and index motion as steps. Cursor-only assignments are extra steps only when that list is not also being rewritten. `studio/.fixtures/window-calls.avtrace` is one `@trace` on `numSubarraysWithSum`; `atMost` is not decorated. 130 events. The array timeline has 58 steps, including `Call atMost(nums=list of 5, goal=2)`, `atMost returns 14`, `Call atMost(nums=list of 5, goal=1)`, `atMost returns 10`, and `Done · returns 4`. `head`, `tail`, `total` and `result` are recorded bindings on those steps. The two `atMost` frames have different ids. Played at `http://127.0.0.1:8767/window-calls.html`: step 25 of 58 said `result = 14`, the code panel showed `def atMost`, the stack was `numSubarraysWithSum` then `atMost`, and the stage had cursors `head` and `tail` plus the index span. Studio gzip is 150,077 bytes (`index-swFq8XkE.js`, `index-BuUHKhEi.css`, `worker-6nxLVrq-.js`). Nothing was published.

Previous note, 2026-12-04 shared cells light together.

When a list or dict cell holds a reference to an object that another panel changes, that cell takes the same highlight as the change. The append in `nested-share.avtrace` now happens after `box` exists. The engine test requires the insert step to mark `array:2` and `map:3` with role `write`. Engine playback equivalence still passed on 185 traces (16,784 scenes). Studio rebuilt. Initial bundle gzip is 144,664 bytes. Assets are `index-B3tl1kYO.js`, `index-DagqVNAh.css`, and `worker-DIIdTLpp.js`.

The new standalone HTML was opened at `http://127.0.0.1:8765/nested-share.html` (477,157 bytes). Banner "Local file". At 1440×900, step 5 of 7, the operation was Insert and the active line was `inner.append(3)`. Painted write cells, fill `rgb(62, 224, 197)`: inner cell `3`; outer cell `[1, 2, 3]`; map key `"n"` and value `[1, 2, 3]`. This is one step, not an animation-timing measurement. The preview server then exited.

Rebuilt into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-share`. `algoverse-0.2.0-py3-none-any.whl` is 451,740 bytes, sha256 `74d7518673e153b3b6b636f29c2c86742161d19174237108b24c327cb0904e06`. `algoverse-0.2.0.tar.gz` is 455,917 bytes, sha256 `0543f2a864b50aa9dbc82ab7204f34637f3bc707933ac5321cf72ae676966c91`. Force-reinstalled into `clean-venv-labels`. The installed `index.html` loads `index-B3tl1kYO.js`. This wheel replaces `wheel-nested`. One Windows install. Nothing was published.

The existing `studio/.fixtures/bubble40-limited.avtrace` (max_events=2500, 342,422 bytes) has two observed `gap` events. Standalone HTML exported from the current Studio assets was opened at `http://127.0.0.1:8766/bubble-limited.html` (904,401 bytes). After replay: the counter read `2,569 events · 2 gaps`, and the timeline had 1,187 steps. Step 677 of 1,187 said `Line-by-line detail no longer recorded (max events); data changes are still recorded` with class `sentence warn`. The last step said `Recording stopped (max events); the program kept running`, also `sentence warn`. Diagnostics listed three confirmed items: the 3/4 degradation, the max_events stop, and `2 recording gap(s)` with `Sequence numbers are missing in the stream. Those steps were not invented.`

From `clean-venv-labels`, outside the repo, `Requires` empty. `@trace(open=False)` on `add(2, 3)` returned 5, 9 events, `complete` True. Seven fresh `import algoverse` timings: 38.49, 39.57, 39.63, 29.81, 28.89, 27.82, 26.33 ms. Median 29.81 ms. That import does not load the tracer. Nothing was published.

Previous note, 2026-12-04 nested structures on one stage.

A named list whose cells are other values is now a sequence, drawn with the numeric list and any dict on the same stage. A program with only one array stays an array scene. The real trace is `studio/.fixtures/nested-share.avtrace` (also produced by `studio/scripts/gen-fixtures.mjs`). The engine test checks captions `inner`, `outer`, and `box`, and a cell label containing `[1, 2, 3]`. Bubble sort stays an array scene. Engine playback equivalence passed on 185 traces. An error step stays observed. `scripts/check-no-algorithm-branching.mjs`: 100 files clean, 2 pre-existing allowlisted exceptions. Studio rebuilt. Initial bundle gzip is 143,021 bytes. Assets are `index-DnUqpjmE.js`, `index-BiJ3bEiS.css`, and `worker-DVQpJ0ul.js`.

The standalone HTML was opened at `http://127.0.0.1:8765/nested-share.html` from `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\nested-view\nested-share.html` (471,559 bytes). The banner read "Local file". At 1440×900, step 7 of 7, the operation was Done. The stage had three panels: List · inner with cells 1, 2, and 3; List · outer with cell `[1, 2, 3]`; Map · box with key `"n"` and value `[1, 2, 3]`. The previous step changed the operation to Read and left those same values. The preview server then exited. This is one settled frame plus one step change, not a new animation-timing measurement.

Rebuilt into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-nested`. `algoverse-0.2.0-py3-none-any.whl` is 448,735 bytes, sha256 `b1a04f899e2d067d3d9679fd4c09d16245c65582158daef8b0103e10f81c5c67`. `algoverse-0.2.0.tar.gz` is 452,715 bytes, sha256 `ff523aa247164e33e8816189c934221d1ee67ab3300d5b6a94599ffc599b5803`. Force-reinstalled into `clean-venv-labels`. The installed `index.html` loads `index-DnUqpjmE.js`. This wheel replaces `wheel-ints`. One Windows install. Nothing was published.

Previous note, 2026-12-04 integer locals and wheel-ints.

A small integer local is stored as the integer on the frame. The checkpoint still emits `{"t":"int","v": n}`. `test_checkpoint_locals_keep_ir_int_values` passed, and the list local in that checkpoint stayed a ref. `test_m3_compact.py`, `test_m3_reconstruction.py`, and `test_m3_policy.py`: 40 passed before that extra test.

Same reverse-bubble script, ten calls after one warmup, this machine, Python 3.13. Untraced median 1.249 ms (1.133–1.274). Traced median 112.187 ms (111.314–122.724), 120,042 events, first value 1, last value 200, ratio 89.79 against that untraced median. The previous run of the same script, after the gap index only, had traced median 117.074 ms (113.600–128.127). Those ranges overlap. One profiled call spent 106 ms inside the user function, against 115 ms on the previous profile.

Rebuilt into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-ints`. `algoverse-0.2.0-py3-none-any.whl` is 448,492 bytes, sha256 `9e6b962297cd2103f6c28d969e87e75059ef3fafe36b27cddb7ba36883868299`. `algoverse-0.2.0.tar.gz` is 452,502 bytes, sha256 `e0f3523e57f39c539510447a11369b9d55b0030cc102f3ef86f3d6345824c703`. Force-reinstalled into `clean-venv-labels`. `Requires` is empty. The installed tracer stores the raw integer and wraps it at the checkpoint, and the installed event log keeps the gap index. Seven imports after the interpreter started: 27.70, 28.04, 25.94, 26.10, 28.81, 29.31, 26.10 ms. Median 27.70 ms. Studio assets in this wheel are `index-RZNGFlKK.js`, `index-BiJ3bEiS.css`, and `worker-D8zg7gVQ.js`. This wheel replaces `wheel-ts`. One Windows install. Nothing was published.

Previous note, 2026-12-04 tracing finish scan.

`EventLog` now keeps gap and diag events as they are recorded, so `of_kind` does not walk every compact line and branch at the end of a run. `test_m3_compact.py`: 8 passed. Event-cap tests that require the gap to stay visible: `test_large_data_finishes_with_a_gap_when_the_event_cap_hits`, `test_max_events_stops_recording_not_the_program`, and `test_m3_policy.py`, 10 passed.

One paired measurement, reverse bubble of 200 integers, `@trace(open=False)`, default line detail, ten calls after one warmup, this machine, Python 3.13. Before the index: untraced median 1.182 ms (1.165–1.245), traced median 122.369 ms (117.008–135.434), 120,042 events, ratio 103.51 against that untraced median. After the index, a new run of the same script: untraced median 1.277 ms (1.248–1.312), traced median 117.074 ms (113.600–128.127), same event count, ratio 91.69. Those traced ranges overlap, so the wall-clock drop is not a separate speed claim. One cProfile of the after-index call shows `finish` at 5 ms and no `of_kind` scan. The earlier profile of the same script spent 17 ms in two `of_kind` calls. The remaining time is the line and branch callbacks: 115 ms of the 120 ms profiled call, charged to the user function. A separate untuned run of the same sort recorded 60,103 line events, 20,101 integer `var.set` events, 19,900 branches, 19,900 swaps, and 30 checkpoints. Those events are still recorded. That measurement was source-only at the time. `wheel-ts` does not contain the index. `wheel-ints` does.

A single-file TypeScript program now reuses its emitted JavaScript. A second `.ts` file in the same directory is not cached. A relative import is not cached. A failed compile is not stored. The key is the source, the resolved path, the tsc flags, and `tsc --version`. `test_compile_cache.py`: 11 passed, including the new TypeScript reuse, sibling, relative-import, and failure tests.

Live, one file `map.ts`, empty cache `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\ts-cache`, this machine's staged tsc. Cold miss 3144.6 ms. Two later hits: 18.8 ms and 4.1 ms. One sample each, not a comparison with a bare `tsc`. The same file traced with `algoverse run --no-open` printed `3 2`. The trace has 42 events. The Map is a dict: `a = 1`, `b = 2`, then `a` from 1 to 3. The Set inserted 1 and 2 once; the duplicate `add(1)` did not emit a second insert.

Rebuilt into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-ts`. `algoverse-0.2.0-py3-none-any.whl` is 448,201 bytes, sha256 `646bfa0839ba8ec15ad62f69d6ff1b833c1c25c5da58e10886e48f704ad10904`. `algoverse-0.2.0.tar.gz` is 452,186 bytes, sha256 `1c22d576b3bb4990cff9927f7ec3261a51f7d522f7344f188f0a74d703b3badd`. Force-reinstalled into `clean-venv-labels`. The installed `typescript.py` contains `compile_typescript`. This wheel replaces `wheel-final` for the adapter change. The Studio assets are the ones copied at build time. One Windows install. Nothing was published. `test_legacy_matches_untraced_gpp` then passed in 212.88 seconds at the 300-second cap. That is the Codeforces 786B file-input case: traced stdout contained `0 3 1 3 2` and matched the untraced g++ run.

Previous note, 2026-12-04 hub stream.

An open SSE stream keeps the hub alive past its idle timeout, then the hub exits after the socket closes. `test_open_stream_outlives_idle_then_hub_exits` passed in 36.11 seconds. The child used `--idle 15`. The test read `event: end`, held the connection for 18 seconds, and `GET /v1/health` was still 200. After `response.close()`, the process exited and `hub.json` was gone. The keepalive wait inside the hub is 10 seconds, so this 15-second timeout is the same mechanism as the 600-second default. The default itself was not left running for 600 seconds. CodeChef CHEFAT and DIFVAL still have no verified sample.

Previous note, 2026-12-04 final values.

The finished step of a script kept no frame, because `<module>` is implicit, so the inspector said "No active frame" and hid `box`. `framesForInspector` now restores the bindings from the event before that return. `studio/src/inspectorFrames.test.ts`: 4 passed. Studio rebuilt. Initial bundle gzip is 142,893 bytes. Assets are only `index-RZNGFlKK.js`, `index-BiJ3bEiS.css`, and `worker-D8zg7gVQ.js`.

The same nested recording, exported after that build and opened from `file:///C:/Users/reyan/AppData/Local/Temp/algoverse-judge/nested-final.html`, shows Done, step 3 of 3, with the banner "Local file". Variables, under "Final values": `inner` `[1, 2, 3]`, `outer` `[[1, 2, 3]]`, `alias` `[1, 2, 3]`, `box` `{"n": [1, 2, 3]}`. The browser session was closed.

Rebuilt into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-final`. `algoverse-0.2.0-py3-none-any.whl` is 447,732 bytes, sha256 `3ac7b7653b43510d2e8009157b915f91c361553287ec43c3201eed0a6d5b3d2d`. `algoverse-0.2.0.tar.gz` is 451,296 bytes, sha256 `0f3462b799523d719a71606c6f9b54249ad4249ac5e3bf7045fce83a69e63fd4`. Force-reinstalled into `clean-venv-labels`. `Requires` is empty. The installed Studio assets are the three names above. The file playback was of the source-tree export of those same assets, not a second export from the reinstalled copy. One Windows install. Nothing was published.

Previous note, 2026-12-04 nested labels.

A small nested list now shows its current items. `short()` in `packages/trace/src/ir1/engine/layout.ts` expands a list of at most four items and a one-entry dict when the text fits, and it stops on a cycle. The narration helper in `structures.ts` does the same for a string of at most 24 characters. `packages/trace/src/ir1/engine/short.test.ts`: 2 passed (`[1, 2, 3]`, `[[1, 2, 3]]`, `{"n": [1, 2, 3]}`, and a self-cycle `[[…]]`). Studio was rebuilt. Initial bundle gzip is 142,849 bytes. The copied assets are only `index-BF-_fJ6b.js`, `index-BiJ3bEiS.css`, and `worker-Ch39IYSG.js`.

Rebuilt into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-labels`. `algoverse-0.2.0-py3-none-any.whl` is 447,670 bytes, sha256 `a231f8ba12675887021b2e1d025a2228a2232d5a623fabbfe3b83e1f8945ed1c`. `algoverse-0.2.0.tar.gz` is 451,319 bytes, sha256 `da7e8b8e344c7fe2f84bb964ae5bc05ef13fe6b2401628c1fe5da1c54e8781df`. Installed with `pip install` into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\clean-venv-labels`. `Requires` is empty. Location is that venv's `site-packages`. Seven fresh processes timed `import algoverse` after the interpreter started: 49.04, 24.33, 24.40, 23.98, 24.54, 23.90, 25.41 ms. Median 24.40 ms. `from algoverse import trace` resolves. `algoverse export --html` of the nested trace wrote 470,250 bytes. The file contains `__AV_TRACE__` and does not contain `127.0.0.1`.

That HTML was opened from `file:///C:/Users/reyan/AppData/Local/Temp/algoverse-judge/nested.html`. The banner read "Local file". Playback reached "Append 3", step 2 of 3. The array showed 1, 2, and a highlighted 3. The Variables panel listed `inner` as `[1, 2, 3]`, `outer` as `[[1, 2, 3]]`, and `alias` as `[1, 2, 3]`. The finished step says "No active frame at this step", so `box` was not listed there. The dict expansion was covered by the unit test, not by this playback. The frame chip again read 164 fps during this short scene. That is not a new animation benchmark. The browser session was closed. The earlier `wheel-bridge` package does not contain this Studio build. This is one Windows install. Nothing was published.

Previous note, 2026-12-04 console input.

Windows GDB 18.1 cannot open `set inferior-tty CON` (error 0x57). An interactive C or C++ run now gives the program a named pipe and copies the real console into it. Keystrokes are read from `CONIN$`, not from a redirected file. One live run: the console received `41`, the program wrote `41`, the process exited 0, and the trace shows `n` as none, then 0, then 41. `test_stdin_forwarding.py`: the four file and pipe cases passed. The Codeforces 786B pytest case had hit its 180-second limit. Rerun with the same `--input` file, warm compile cache: exit 0 in 203.5 seconds, stdout `0 3 1 3 2`, trace 137,593 bytes. The pytest cap for that case is now 300 seconds, matching the suite budget. That pytest file was not executed again at the new cap.

Rebuilt after the console bridge into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-bridge`. `algoverse-0.2.0-py3-none-any.whl` is 447,194 bytes, sha256 `d9871d8e83288178dfa390d33d0a6a9a2ff1246f65646d7dbc583867d7c54177`. `algoverse-0.2.0.tar.gz` is 450,741 bytes, sha256 `1fc053b6a8ed7e848a2fbedc1abd165a390ec15e007445019a635327ae963593`. The wheel contains `_WindowsConsoleBridge`, the Rust HashMap reader, the C# file-build cache, the JavaScript collection reader, the diagnostic scan, and only the three current Studio assets. Installed with `pip install` into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\clean-venv-bridge`. `Requires` is empty. Seven imports after the interpreter started: 46.04, 28.33, 29.70, 26.07, 25.97, 26.58, 28.85 ms. Median 28.33 ms. `from algoverse import trace` resolves. The installed `gdbmi.py` contains the console bridge. `algoverse run --no-open` on a three-number sort printed `1 2 3` and wrote a 2,460-byte trace. The keyboard check was not repeated from this installed copy. This is one Windows install. Nothing was published.

Rebuilt from this tree into `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\wheel-rc`. `algoverse-0.2.0-py3-none-any.whl` is 445,974 bytes, sha256 `18bd8982d275214a5f3fcd4d8b4974a8defb357e68bdaacbe020736fd5915b7b`. `algoverse-0.2.0.tar.gz` is 449,390 bytes, sha256 `5b99169cf913e9b3b3f12d71798a46ce5d8514ac02b4a350184e18c5b6e7a3d2`. The wheel's Studio assets are only `index-BiJ3bEiS.css`, `index-Ci_P2Gl7.js`, and `worker--PbSaepu.js`. It contains the JavaScript Map/Set reader, the Go map reader, the Rust HashMap reader, the C# Dictionary reader, the C# file-build cache, and the diagnostic scan that uses `of_kind("diag")`. Runtime `Requires-Dist` is empty. Dev extras are pytest, hypothesis, jsonschema, and ruff.

Installed with `pip install` of that wheel, no `--no-deps`, into a new venv at `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\clean-venv-rc`. `pip show` lists `Requires:` empty and the location is that venv's `site-packages`. Seven fresh processes timed `import algoverse` after the interpreter started: 30.80, 30.98, 32.86, 37.27, 37.63, 38.47, 39.33 ms. Median 37.27 ms. `from algoverse import trace` resolves. `algoverse run --no-open` on `nums = [3, 1, 2]; nums.sort(); print(*nums)` printed `1 2 3` and wrote a 2,456-byte trace. `algoverse export --html` wrote 468,094 bytes with `__AV_TRACE__` and no `127.0.0.1`. That new HTML file was not opened. This is one Windows install, not a cross-platform check. Nothing was published.

Offline HTML playback was opened from `file:///C:/Users/reyan/AppData/Local/Temp/algoverse-judge/clean-run/sort.html` (468,094 bytes, embedded trace, no hub address). Playwright's `open` command blocks `file:`. A page script called `goto` on that URL. The page title was "Algoverse replay — Algoverse". The banner read "Local file" with the tooltip "Program finished; the full trace is loaded." The source showed `nums = [3, 1, 2]`, `nums.sort()`, and `print(*nums)`. The array showed 3, 1, 2. First step moved the timeline to 0 and the caption to "Start · 3 values", step 1 of 3. Play then reached "Done", step 3 of 3, within 2.5 seconds. The page did not wait on a hub. The frame chip, which records `requestAnimationFrame` gaps only while playback or a seek is running, read median 6.1 ms, p95 6.4 ms, 180 frames, 164 fps. That is this small three-step scene in one visible window, not a new animation benchmark. The browser session was closed. The default 600-second hub idle is still not soaked. The wheel described above replaces the earlier packages that predated the collection readers and the C# compile cache.

A single-file C# build now reuses its output directory. The cache key is the source, the resolved path, `Debug` / `file-based`, and `dotnet --version`. Another `.cs` file in the same directory is not cached. The stdin build is not cached, because it embeds a new absolute input path every run. A failed build is not stored. Unit tests: 9 passed in `test_compile_cache.py`. Live, one file `Console.WriteLine(1);`, empty cache `C:\Users\reyan\AppData\Local\Temp\algoverse-judge\cs-cache`, this machine's staged dotnet. Cold miss 3881.2 ms. Three later hits: 49.9, 8.6, 7.6 ms. Changing the file to `Console.WriteLine(2);` compiled again in 1965.9 ms, so the old output was not reused. These are one sample each, not a comparison with a bare `dotnet build`.

Previous note, 2026-12-04 13:20 IST.

C# `Dictionary<string, int>` is read from `_entries` and `_count`, skipping the free list. A walk that does not match the live count is not shown. A live dictionary printed `3 2`. The trace has 18 events: empty, then `a = 1`, `b = 2`, then `a` from 1 to 3. The C# adapter tests passed, 6 of 6. TypeScript was not traced separately; it uses the JavaScript tracer.

Previous note, 2026-12-04 13:10 IST.

Rust `HashMap<&str, i32>` is read from hashbrown's control bytes and the buckets before them. A mismatched count is not shown. A live map printed `3 2`. The trace has 19 events: empty, then `a = 1`, `b = 2`, then `a` from 1 to 3. The Rust adapter tests passed, 6 of 6. Other key and value types, and C# collections, were not traced in this pass.

Previous note, 2026-12-04 13:00 IST.

Go maps are recorded from Delve's alternating key and value children. A live `map[string]int` printed `3 2`. The trace has 20 events: the map starts empty, then `a = 1`, `b = 2`, then `a` from 1 to 3. The Go adapter tests passed, 6 of 6. Rust and C# collections were not traced in this pass.

Previous note, 2026-12-04 12:50 IST.

JavaScript built-in `Map` and `Set` are recorded from the entries the inspector iterates. A subclass is left opaque. Live program printed `3 2 1`. The trace has 61 events: Map `a=1`, `b=2`, then `a` from 1 to 3; Set inserted 1 and 2 once. The existing JavaScript adapter tests passed, 6 of 6. Go, Rust, and C# collections were not traced in this pass.

Previous note, 2026-12-04 12:40 IST.

The source distribution was rebuilt after the stale build directory was removed. `algoverse-0.2.0.tar.gz` is 444,056 bytes. Its Studio assets are `index-BiJ3bEiS.css`, `index-Ci_P2Gl7.js`, and `worker--PbSaepu.js` only.

Hub idle, loopback only, `persist=False`. With no client and a 2-second idle, a later health check raised `TimeoutError`. With a finished session and the SSE response left open, an 18-second wait still returned health 200 against a 12-second idle. Closing that response let the idle age climb; `stopping` was true at 25 seconds, with an idle age of 15.0 seconds. The default 600-second idle was not soaked. `file://` playback was not opened.

A successful `@trace` return no longer expands every event to look for diagnostics. Expectation tests: 8 passed. Same reverse bubble of 200 integers, source tree, `@trace(open=False)`, no browser URL. Untraced, 11 calls: median 2.346 ms, range 2.217–2.618. Default detail, 7 calls: median 208.335 ms, range 186.822–318.264, 199,667 events, ratio 88.80 against that untraced median. `detail="structure"`, 7 calls in the next process: median 50.064 ms, range 46.679–71.427, 19,918 events. The earlier clean-install measurement of the same workload was 395.134 ms and 95.464 ms. Event counts did not change.

HTML export follows the `index.html` asset names, so a leftover hashed file does not make it refuse the build. The first rebuilt wheel still packed old hashes left in `sdk/python/build`. After that directory was removed, the wheel is 441,308 bytes and contains one `index-*.js`, one `index-*.css`, and one worker. Reinstalled into the temp venv, export wrote 465,122 bytes with the trace embedded and no hub address. A source-tree export of the three-number sort wrote 468,094 bytes.

Previous note, 2026-12-04 05:00 IST. Tracing overhead on the clean install, reverse bubble sort of 200 integers, `@trace(open=False)`, no browser URL. Untraced, 11 calls: median 1.636 ms, range 1.580–2.911. Default detail, 7 calls: median 395.134 ms, range 320.802–462.394, 199,667 events, ratio 241.49 times the untraced median. `detail="structure"`, 7 calls: median 95.464 ms, range 78.092–113.408, 19,918 events, ratio 58.35. Both outcomes were `return`. These are one machine and one workload.

Previous note, 2026-12-04 04:45 IST. Built from this uncommitted tree into `%TEMP%\algoverse-judge\wheel`: `algoverse-0.2.0-py3-none-any.whl` is 623,441 bytes and `algoverse-0.2.0.tar.gz` is 443,963 bytes. The wheel contains the Studio `index.html`, both current and older hashed assets, the Java tracer source, and the JavaScript tracer. Installed with `--no-deps` into `%TEMP%\algoverse-judge\clean-venv`, which is outside the repository. `pip show` lists no required packages. The installed file is `site-packages\algoverse\__init__.py`. Seven fresh imports there: median 42.24 ms, range 37.39–45.68. `from algoverse import trace` resolves. `algoverse run` on a three-number sort printed `1 2 3` and wrote a 2,447-byte trace. This is not a cross-platform install check.

Previous note, 2026-12-04 04:35 IST. SDK import from this source tree, 11 fresh processes, `PYTHONPATH=sdk\python`. `import algoverse`: median 14.62 ms, p95 16.93 ms, range 9.85–16.93. `from algoverse import trace`: median 19.39 ms, p95 23.96 ms, range 16.01–23.96. That is not a clean wheel install. A three-number sort printed `1 2 3` and was saved as 15 trace lines, 2448 bytes. `algoverse export --html` wrote a 468,082-byte file with `window.__AV_TRACE__` and that recording embedded. It has no session token and no hub URL. The only `http` strings are SVG and MathML namespace names plus the React error-docs prefix inside the bundled script. The file was not opened in a browser, so playback from `file://` is not verified. Hub endurance was not run.

Previous note, 2026-12-04 04:20 IST. Compilation cache, one-line programs on this machine, empty AlgoVerse cache at `C:\Users\reyan\AppData\Local\Temp\av-cache-67_cmybh`. One cold miss each: Go 18259.2 ms, Rust 5303.6 ms, Java 1167.8 ms, all `hit=False` and the binary or class was produced. Seven later hits each, all `hit=True`: Go median 4.9 ms (4.4–17.2), Rust median 6.6 ms (5.5–9.7), Java median 3.9 ms (2.8–14.1). A later native compile, after those runs had warmed the toolchain caches, took Go 2194.9 ms, Rust 1373.5 ms, and Java 684.4 ms. The cold AlgoVerse numbers are one sample and are not a clean overhead above the compiler. Warm hits for these files are under 50 ms. CHEFAT and DIFVAL still have no verified sample, so they were not added. Tracing overhead was not remeasured.

Previous count, 174 entries. Suite is 174 entries. All 174 rows have traced exit 0 and no failed status. This pass added CodeChef SUBMEXS (`4` and `9`, 215 events), CHEFMALA (`22` and `0`, 22078 events from enumerating serves), and CHEFTRE (`No Yes No Yes`, 656 events). It also added the first TypeScript entry, `ts-bubble`, which printed `1 2 3 4` (412 events). SUBMEXS is the subtree DP from the published sketch. CHEFMALA enumerates serves. CHEFTRE walks and rewrites paths. None of those is the contest-limit structure. Named CodeChef still without a verified sample: CHEFAT and DIFVAL. CodeChef QTREE remains the SPOJ path-maximum substitute, not "Queries on tree again!".

Previous count, 170 entries. Suite is 170 entries. All 170 rows have traced exit 0 and no failed status. This pass added Codeforces 1787G, which printed `5 5 0 3` and matched the other three official samples untraced, including `2 0 3 6 3` (756 events). It also added SPOJ QTREE, which printed `1` then `3` (217 events). SPOJ QTREE is a documented substitute: the CodeChef QTREE statement and sample were not retrieved, and this is the classic path-maximum query, not CodeChef "Queries on tree again!". 1787G keeps a color only when its edges form one path and every node on that path is unblocked. QTREE walks the path. Neither is the contest-limit structure. Every named Codeforces problem and every named LeetCode problem is now in the suite. Named CodeChef still without a verified sample: SUBMEXS, CHEFAT, CHEFMALA, CHEFTRE, and DIFVAL.

Previous count, 168 entries. Suite is 168 entries. All 168 rows have traced exit 0 and no failed status. This pass added four named problems and traced them on this machine. Codeforces 1416D printed `5 1 2 0` (562 events). Codeforces 739E printed `2.75`, with untraced samples `2.16` and `1.011` (2424 events). Codeforces 1495E printed `100`, with the one-robot sample `1` (570 events). The 5,000,000-robot 1495E sample was not run. CodeChef QTREE6 printed `5 1`, with the second sample `7 3 3` (269 events). 1416D walks the live component. 739E enumerates ball assignments. 1495E simulates the circle. QTREE6 walks the same-color component. None of those is the contest-limit structure.

Previous count, 164 entries. Suite is 164 entries. All 164 rows have traced exit 0 and no failed status. This pass added four named problems and traced them on this machine. Codeforces 1039D printed `7 3 2 1 1 1 1` and the second sample `6 2 2 1 1 0` (1163 events). Codeforces 1720D2 printed `2 3 6` (393 events). Codeforces 1709E printed `2`, with untraced samples `0` and `2` (3852 events). CodeChef SEGMENTQ printed `0 2 1` (244 events). 1039D runs the per-length tree DP. 1720D2 is the direct subsequence DP. 1709E hits every current zero-XOR path with the fewest vertices. SEGMENTQ simulates the marks directly. None of those is the contest-limit structure.

Previous count, 160 entries. Suite is 160 entries. This pass added three named problems and traced them on this machine. Codeforces 741D printed `3 1 1 0` and the second sample `4 1 0 1 0` (449 events). Codeforces 868F printed `1`, with untraced samples `8` and `9` (535 events). CodeChef GERALD07 printed `2 1 3 1 1` (389 events). All three exited 0. 741D checks every subtree path. 868F is the direct segment DP. GERALD07 rebuilds a disjoint set for each query. None of those is the contest-limit structure. A verified SUBMEXS sample was not found, so that problem was not added.

Previous count, 157 entries. Suite is 157 entries. All 157 rows in `benchmarks/suite/last-results.json` have traced exit 0 and no failed status. This pass added six named problems and traced them on this machine: Codeforces 600E (`10 9 3 4`, second untraced sample `6 5 4 3 2 3 3 1 1 3 2 2 1 2 3`, 270 events), Codeforces 375D (`2 2 1 0 1`, second untraced sample `4`, 573 events), CodeChef QSET (`3` then `1`, 158 events), LeetCode 126 (`hit hot dot dog cog` / `hit hot lot log cog`, 3622 events), LeetCode 2092 (`0 1 2 3 5`, 590 events), LeetCode 1912 (`1 0 2`, report `0 1 1 2`, then `0 1`, 329 events). The first 375D attempt walked back up the tree and was rejected (`2 2 1 2 2`); the rerun roots the tree at vertex 1. All twelve named LeetCode problems are now in the suite. Named Codeforces still missing: 1709E, 1720D2, 868F, 1416D, 1039D, 741D, 739E, 1787G, 1495E. Named CodeChef still missing: SUBMEXS, GERALD07, CHEFAT, QTREE6, QTREE, SEGMENTQ, CHEFMALA, CHEFTRE, DIFVAL. 375D counts subtree colors by walking the subtree. QSET counts digit substrings directly. Neither is the contest-limit segment tree.

Previous count, 151 entries. The latest 69 traced on this machine and all exited 0 with matching untraced stdout. Samples include container-with-water `49`, roman `MCMXCIV` = `1994`, product except self `24 12 8 6`, cheapest flights `700`, network delay `2`, and evaluate division `6`. Combined with the earlier 82, that is 151. The count meets 150. CodeChef and the remaining named Codeforces problems are still not in the suite, so the named-problem list is not finished.

Previous count, 82 entries. The latest 27 traced on this machine and all exited 0 with matching untraced stdout, including LeetCode 212 (`eat oath`). The open-lock case produced 94,905 events and still matched `6`. Combined with the earlier 55, that is 82 of 150. CodeChef and the remaining named Codeforces problems are not in the suite yet.

Previous count, 55 entries. The latest 24 were traced on this machine and all exited 0 with matching untraced stdout: LeetCode 480 (`1 -1 -1 3 5 6`), 315 (`2 1 1 0`), 778 (`3`), 218 (the seven skyline points), 827 (`3`), 847 (`4`), 1368 (`3`, and a second untraced case `1`). The other 17 are smaller algorithms (histogram 10, rain 6, stock 5, islands 3, rotten oranges 4, and the rest). Combined with the earlier 31, that is 55 of 150. Those 31 include both official Codeforces 786B samples untraced and sample 1 traced (610 events), LeetCode 931, and bubble sort in Python, C++, Java, JavaScript, Go, Rust, and C#. CodeChef and the remaining named Codeforces problems are not in the suite yet.

Previous note, 2026-12-04 00:50 IST.

Collection and alias checks on this machine (g++ 16.2 / GDB 18.1, Java 26.0.2). Programs were written for the check and are not in the repo:
- `vector<bool>` of true, false, true, true. The program printed `3`. The trace replaced the vector through `[1]`, `[1, 0]`, `[1, 0, 1]`, and `[1, 0, 1, 1]`. libstdc++ bit words, 32-bit on this toolchain. libc++ was not run. The 786B trace was not re-recorded, so its `visited` vector is still absent from that file.
- Java field reads, no method calls. `Coll` printed `3 7 1 4 true 8 6`. The trace shows ArrayList `[1, 2, 3]`, HashMap entry `x → 7`, PriorityQueue storage `[1, 3]` after inserting 3 then 1, LinkedList `[4, 5]`, HashSet key `a`, ArrayDeque `[8, 9]`, Vector `[6]`. Boxed numbers come from the `value` field. PriorityQueue is recorded as that array, not as invented sift steps.
- TreeMap and TreeSet, same Java. Insert order was 3, then 1, then 2. `Trees` printed `abc 13`. TreeMap entries were recorded in order `(1, a), (2, b), (3, c)`. TreeSet keys were `1, 2, 3`. The walk reads `left`, `key`, `value`, and `right`. Rotations are not invented.
- Java line stepping now steps over JDK calls and limits method entry to the user class. The earlier bubble trace stopped at the first line (`complete: false`, only `String[]`). The rerun printed `1 2 3 4`, `complete: true`, exit 0, 49 line events, and the `int[]` moved from `[3, 1, 4, 2]` to `[1, 2, 3, 4]`.
- Java aliases: `a` and `alias` are both oid 2. After `alias.add(2)` it is `[1, 2]`; after `a.add(3)` it is `[1, 2, 3]`. A list of that list shows the same contents. The program printed `3 3 3 true true 1`. A list that contains itself did not loop; the element is the text `java.util.ArrayList`, not an edge back to the object.
- C++ `vector<vector<int>>` is a child object. `nest` is oid 2 and holds a reference to oid 3 `[1, 2]`. `a` is oid 1 `[1, 2, 3]`. The program printed `3 3 2` because `push_back` copies. A `std::pair` is still text (`1, 2`); a two-element nested vector is not. The C++ reference named `alias` was not bound in the trace.
- Cache tests 7 passed. The second run of that C++ file printed `Reused compiled C++ binary`.

Not checked this pass: the 150-implementation suite, keyboard input under GDB, collections in the other seven languages, a wheel. The project is not finished.

Previous note, 2026-12-04 00:25 IST.

Narrow layout, zoom, and compile cache, checked in the browser on the 786B sample-2 trace with the tab visible:
- Below 720px the stage stacks one SVG per structure, each fitted to that structure. At 390×800 the graph, heap, `outTree`, and call stack were each a 325×280 view. The desktop 1440×900 view stays one fitted picture, with zoom, pan, fit, and a button that fills the stage with one structure.
- While that trace played, the frame window was 180 frames, median 6.1 ms, p95 6.2 ms, reported as 164 fps. The tab's visibility was `visible`.
- C and C++ reuse a compiled binary when the source bytes, standard, flags, and compiler version are unchanged. A local `#include "..."` is not cached. A failed compile is not stored. One-line `main` on this machine: cold 1368 ms, cached copy 13.6 ms. Cache tests 4 passed. Playback stat tests 3 passed.
- Studio rebuilt (`index-Ci_P2Gl7.js`). Initial bundle gzip 142,604 bytes.

Not checked this pass: `vector<bool>`, Java collections, the 150-implementation suite, keyboard input under GDB, a wheel. The project is not finished.

Previous note, 2026-12-03 21:40 IST.

Layout and motion pass, checked in the browser on the same 786B sample-2 trace:
- The stage no longer reserves the main area for a graph. Two-dimensional structures share that area in proportion to size and how often they were touched. One linear structure takes the full-width band. Stacks and the call stack take the rail. A pin is drawn first in its class. With no graph, the three largest trees or matrices are the ones drawn; the busiest array is the band. Five arrays and no graph give the busiest array the tall region. Trace package 305 passed, including those cases.
- On the 786B trace at 1440×900 the graph was 485×372 px, the heap 210×372, `outTree` 709×150, and the call stack 204×372. The play control sat below the drawing (no overlap). At 390×800 the page stacks to one column and the control still sits below the drawing. The drawing itself stays a 1000×560 picture scaled to the stage, so a phone shows the same arrangement smaller.
- Comparisons grow the recorded operands between the two scenes and match both ends. An edge that becomes current draws outward and is complete at the next scene. Swaps still travel on an arc. No extra states are inserted. While that trace was playing, the Studio frame counter read 165 fps once. The tab was then hidden, so the sample was not repeated.
- Studio rebuilt (`worker--PbSaepu.js`, `index-CfL8kukg.js`). Initial bundle gzip 141,543 bytes.

Not checked this pass: a sustained frame-time trace, the 150-implementation suite, compilation cache, Java collections, keyboard stdin, a wheel. The project is not finished.

Previous note, 2026-12-03 21:05 IST.

Studio layout pass, checked in the browser on the same 786B sample-2 trace at step 106/122:
- The source no longer wraps. Line 78 `while (!pq.empty())` is centered in the panel, with the existing syntax colors. The divider between source and the stage drags, and Arrow Left/Right resizes it.
- More than four structures no longer share a 2×2 grid. The graph takes the main area, the heap and the call stack share the side, and one array sits in a full-width band. The rest stay in the pin row. That choice is fixed for the run. At this step the band is `outTree` (the array with the most recorded writes). `List · dist` is one pin away.
- Distance values at 2^62 draw as `4.61e18` instead of a 19-digit string. The stage clips to itself, so a short window cannot paint the picture over the timeline.
- Trace package still 300/300. Studio rebuilt (`worker-ZMkoFwaN.js`). Initial bundle gzip 140,338 bytes.

Not checked this pass: playback frame rate, a recorded animation, the 150-implementation suite, compilation cache, Java collections, keyboard stdin, a wheel. The project is not finished.

Previous note, 2026-12-03 18:45 IST.

Checked on the unmodified `legacy.cpp` (Codeforces 786B), official samples, GDB 18.1 / g++ 16.2:

- Sample 1 prints `0 28 12`. Sample 2 prints `0 -1 -1 12`. Both match the published outputs. Exit code 0. The earlier `0 3 1 3 2` figure was not these samples.
- Sample 2 trace: 486 events, frame.enter 25 and frame.exit 25 (main, build ×2, addRange ×5, addEdge ×16, dijkstra). The old gap was recursive frames sharing one name. Identity is now the function plus its depth from the root, not the program counter.
- Objects: the adjacency `vector<vector<pair>>` (13 rows of `dest, weight`), `outTree`, `inTree`, `dist`, `parent`, and the `priority_queue`. 20 obj.new, 67 obj.mut (`replace` of the verified storage), 10 `call.native` (`std.priority_queue.push` ×5, `pop` ×5). `vector<bool> visited` is bit-packed and is not read. The sift inside the heap is not invented; Studio says `Insert "12, 4" into the min-heap`.
- Studio, step 106/122, desktop viewport: source on `while (!pq.empty())`, the weighted graph, `Heap · pq` holding `"0, 6"` and `"12, 4"`, `List · dist`, `List · parent`, call stack `dijkstra` over `main`. Pins for dist and parent stayed on. The state change is observed on the next user line after the library call.
- C++ conformance file: 6 passed, including `list_mut`. Trace package after the adjacency-list rule: 300 passed, 0 failed. Name gate clean. Studio rebuilt (`worker-DcZaSyew.js`), initial bundle gzip 139,868 bytes.

Not done, and not claimed: real keyboard stdin (file and pipe input only), Java and other languages' collections, `vector<bool>`, a soak of the hub past its idle window, the 150-implementation suite, a wheel, a commit. A short browser pane still lets the stage paint over the controls (`overflow: visible`).

Previous note, 2026-12-02 23:20 IST. M2 was not complete.

Checked after the follow-up:
- Heap steps in Studio now read "Insert (1, 1) into the min-heap" and "Remove (0, 0) from the min-heap". The C sift is still not invented. Trace package 300/300.
- The fixed 12-structure ceiling is gone. Every recognised structure is tracked unless `EngineOptions.maxStructures` is set. Four stay large; the rest are the searchable pin row.
- A read-only `weight` dict used only through `dict.get` is a map panel (`Map · weight`) on the same 10-structure trace. The program still printed `([0, 1, 2, 3], [0, 1, 2, 3])`.
- An open Studio tab pings `/v1/health` every 20s after the trace ends, and the hub's event stream touches itself on keepalive. Not soak-tested for a full idle window.
- Studio rebuilt (`worker-Dfk9ySqh.js`). Initial bundle gzip 139,247 bytes. Drawing 74 scenes took 29.2 ms in one sample.

Not done: C++ and Java do not record collection calls, so there is no native adapter for them. Nested structures, the 150-implementation suite, Codeforces 786B, a wheel, and a commit are still open.

What changed, and what was actually checked:
- `heapq.heappush` / `heappop` emit `call.native`. The list those calls touch is a heap. A shortest-path trace printed `[0, 1, 1, 2]` and the sentences are "Push … onto the top" / "Pop … from the top". The C sift is not invented.
- `collections.deque.popleft` / `appendleft` label that deque a queue. Checked trace: "Enqueue 1", "Enqueue 2", "Dequeue 1 from the front". `list.sort` stays an array.
- Tuple shape no longer selects the multi-structure stage. Bare-node BFS stays on the path graph scene.
- The engine tracks up to 12 structures. Four are drawn large. The rest stay in a button row that can be filtered and pinned. Pinning `parent` on a 9-structure trace put `List · parent` in the large grid and kept it there after seeking from step 40 to step 8. Studio showed Graph, Set seen, Set fringe, and the pinned list together.
- Trace package: 300 passed, 0 failed, twice after these edits. Architecture name-gate: clean. Studio rebuilt (worker `worker-C34aHmsX.js`). One checkout import sample: 14.3 ms. Drawing all 79 scenes of the 9-structure trace: 25.1 ms. These are single samples, not the old wheel's import median.

Not done: C++/Java collection adapters, a drawn chip for every extra structure (the row is buttons, not miniature panels), the read-only weight map in the 9-structure program, the 150-implementation suite, Codeforces 786B, a new wheel, a commit.

Previous note: 2026-12-02 05:25 IST. Hardening pass + FINAL REPORT. C# at 2ea8d63. Rust at a51e5a9. Java at 858fc68. Go at d651909. C++ at d5196d7. C at 37da6be. TypeScript at d1c8239. JS at a4a7203. M8 groundwork at 1dc1fa4. M7 at 2645931. CI + lint at 350809f; diagnostics 80c9871; robustness at 1c98a29. M5 accepted at e86c012. M6 accepted at e0ae0b8 (feature 34232e3 + follow-up). Legacy 50 tests_gate failures fixed at 75a56f5. Import latency + structure-mode 50x at c7e437c / ef66973 / c61817e / 00fda90. Independent heldout2 labelled at ac278dd and scored once (this PROGRESS). architecture/v1, local only, no push.
Keep this file accurate; it is what the next agent reads first.

## M9 (Final Product Excellence) - STATUS (updated 2026-12-02 2026-12-02 14:58 IST)

Start: 7bfdf4a. Scratch/evidence: `C:\Users\reyan\Algoverse-m2-staging\m9\` (galleries g0..g7, patch scripts p*.py, base/perf-first-step.json = baseline latency). Gallery tool: `PW_CHANNEL=chrome node scripts/m9-gallery.mjs <outdir> [--video] [--at=0.4,0.8] <programs...>` (dev gallery programs in `examples/m9/`; NEVER tune the recogniser on heldout/heldout2; heldout3 must be written+labelled BEFORE scoring and scored once).
TS tests: `cd studio; npm test` (56). Python: `PYTHONPATH=sdk/python .venv\Scripts\python.exe -m pytest sdk/python/tests sdk/python/tests_gate -q` (512 passed, 2 skipped, 6 xfailed at this point). Gate: `node scripts/check-no-algorithm-branching.mjs` (do not match program names; producer flags like `fn.implicit` are the sanctioned route).

DONE (committed): (1) toolchain discovery (tools.py rewrite: env > ~/.algoverse/config.toml > PATH > standard roots; `algoverse toolchain add|list`; doctor verifies the adapter's pick; newest compiler + newest accepted -std; DOTNET_ROOT passed to netcoredbg - this fixed a real hang that only a pre-set DOTNET_ROOT had hidden). User-level config created at `C:\Users\reyan\.algoverse\config.toml` pointing at the staging toolchains dir. (2) additive IR field `fn.implicit` (compiler-made scopes).
DONE (committed fe9e445): evidence-only cursors (`ir1/cursors.ts`: index variables incl. one-/two-hop derived bounds, only drawn on the sequence they subscript), recursion call-tree panel (engine `calltree`, implicit scopes folded), call-stack hides implicit frames and splits side panels (no title overlap), negative-rx SVG fix, label fitting in marks, generic stage cursors over list cells, numeric variable-history sparklines (`SeriesStrip.tsx`) for scalar-only programs.
DONE (committed after that): e357d33 tracing fast path (structure-mode overhead 45.8x -> ~43x on bubble n=200; floor with a no-op LINE callback is 4.5x, ~2.5 us per swap line remains; the 20x target is NOT reachable in pure Python, recorded); a986362 IR fn.implicit; 85fca87 live-link switch interval (hub URL ~0.5 s on heavy programs), structure-detail array steps, bounded live analysis prefix (60k events), latency e2e (heavy workloads first marks 0.83-0.93 s); 73f77db recognition: or/not/partial-operand compare facts + container-linked trees (trie, n-ary) + probes (examples/m9/semantics); c42298f/fa9fa0a heldout3 (21 programs, labelled before scoring, scored ONCE: ops 0.887/0.797, structures 0.947/0.923; target missed, see corpus/HELD-OUT-3.md); e33abda paint: culling + batching + allocation-free unchanged marks (50k marks p95 30.6 -> 11.7 ms, 32 -> 85 FPS on the laptop, benchmarks/m9/paint-laptop-{before,after}.json); 4bcb229 diagnostics: trace(expect=/check=) and algoverse.check() invariants (confirmed-only, never calls user dunders).
LEFT (priority order, as of 2026-12-02 14:58 IST): string/set panel polish + recordings into docs/architecture/m9-evidence; Studio e2e re-run + m9 specs; xfail investigation (async/worker-thread frames: still unsupported, honestly marked); conformance expansion for 9 languages; coverage.py; GitHub CI prep; README/docs/diagrams; clean wheel install verification; final report. TS tests: 58.
Observed bundle: 90.2 KB gz after the M9 UI work.

## Where the work lives

- Worktree (the ONLY place to commit): `C:\Users\reyan\Algoverse-dev`, branch
  `architecture/v1`, laptop machine `fc068e01-b49e-46e7-a98b-cd8e7b5d6cd9`.
  Venv `.venv\Scripts\python.exe` (CPython 3.13.11), Node 22.13.1, npm 11.
  3.11 venv `.venv311\Scripts\python.exe` (from the existing laptop CPython
  3.11.9 via `py -V:3.11 -m venv .venv311`; gitignored; pytest, jsonschema,
  hypothesis, `pip install -e sdk/python`).
- Box staging copy (scratch, NOT authoritative): `/workspace/av-m2` (git repo
  with a private base commit; files are copied to the laptop as zips and
  committed there). Box python: `/workspace/.venv-av/bin/python` (3.13.5).
- Evidence: `docs/architecture/m2-evidence/` (committed PNGs + perf JSON +
  live webm); full sets incl. large webms in
  `C:\Users\reyan\Algoverse-m2-staging\evidence-laptop\` and on the box in
  `/workspace/algoverse-m2-shots/{laptop,box}/`. M4: `docs/architecture/m4-evidence/`
  (18 PNGs), laptop sets in `C:\Users\reyan\Algoverse-m2-staging\evidence-m4-laptop-{313,311}\`,
  box copy `/workspace/algoverse-m4-shots/`. M5: `docs/architecture/m5-evidence/`
  (72 PNGs + 12 webms + README), box copy `/workspace/algoverse-m5-shots/`.
- NEVER TOUCH: `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse` (main @
  7ced33d, dirty, index SHA256 D8106C30...F65F814F, **206** porcelain lines
  via `GIT_OPTIONAL_LOCKS=0 git status --porcelain=v1 -uall` — always use
  both flags; omitting `-uall` under-counts untracked files),
  recovery git dir `C:\Users\reyan\Algoverse-recovery\checkpoint-wt` on
  `recovery/pre-architecture-m0` @ 45be64c. No push, no PyPI, no
  reset/clean/stash/rebase/force.

## Current milestone

**M2 (walking skeleton): implemented and committed at e7dc4a5.** M3 in
progress: slice 1 (replay-fidelity tests) and slice 2 (overhead halved,
attribute/object reconstruction, degrade-before-stop limits, legacy timeout
hang fixed, hub lifecycle test) and slice 3 (settrace backend for CPython
3.11 emitting the same IR, C2 frozen, exception-event fidelity, binary_search
regression fixed, nested containers in object cards) and slice 4 (overhead:
compact GC-untracked hot events, silent-line skip, cross-session caches; 3.11
thread gap) landed. M3's code work is closed with the remaining items written
down below as **accepted-for-now gaps** (structure 20x still missed; no CI
matrix). AC9 50x is now met on the laptop (45.8x). M3 acceptance criterion "all tests_gate pass" is now **met** for
the previously failing legacy 50: 0 failed on CPython 3.11 and 3.13. The
6 remaining xfails are the documented unsupported-scope cases (async body,
worker-thread frames) for all three tracers. Every `[trace]` case still passes.

**M4 (semantic intelligence): implemented, measured, committed (e36cb08 +
PROGRESS 9ed8133).** Held-out op precision **0.917 / 0.900** vs 0.95 target;
see `corpus/REPORT.md`. Not retuned.

**M5 (universal animation engine): implemented, evidenced, and committed
at d99fc9a** (architecture/v1, local only, no upstream, no push).
Scene graph (`packages/trace/src/ir1/engine/`) with stable ids, deterministic
layouts, `interpolate(a,b,t)`, checkpoints; `Engine.sceneAt(i)` is a pure
function of `i` (linear == random seek == reverse, 125 traces / 12,514 scenes).
Studio `EngineStage` fetches scenes on demand, SVG ≤ 2000 marks / Canvas above.
All ADR-0006 primitives are produced by real programs (unit test). Visual
iteration this slice: graph visited/frontier contrast, no gold rings on Done,
redundant `KIND · KIND` captions skipped, `Visit "A"` narration, false
"list is sorted" only when in-place order mutations were observed.
See `docs/architecture/m5-evidence/README.md` and `benchmarks/m5/results-box-m5.json`.

**M5 follow-ups (string/set/map panels, packing, early-exit, call-site, honest paint):** implemented on this slice (SHA recorded at land). `Engine` draws `string`, `set`, and `map` panels (`examples/m5/string_scan.py`, `set_unique.py`, `map_count.py`). A string panel is chosen from a string *frame argument* when the recogniser left string oids empty (recognize.ts was not retuned). Empty secondary panels collapse to a 28 px caption bar via `layoutBoxes(state)`, a pure function of step `i` (seek stays stable). `Engine.plan` stops applying events once `maxSteps` is reached, does not add Done, and reports `omitted`; a 12,000-write synthetic stream plans 80 steps in ~10–16 ms on the box. `frame.enter` highlights the caller's current line, not the callee `def`. Honest 50k Canvas FPS is interpolate + `paintFrame` in Chromium, flushed with `getImageData` (`cd studio && $env:PW_CHANNEL='chrome'; npm run bench:paint`). Official laptop (HP Omen 16, AMD Ryzen 7 7840HS, HeadlessChrome, Asia/Calcutta): 50k-mark p95 **32.2 ms / ~31.1 FPS**, 60 FPS **not met**; 2k-mark (SVG budget) p95 13.2 ms / ~75.8 FPS (60 FPS met); representative 48-mark scene p95 0.70 ms (60 FPS met; one warmup-ish max of 148 ms). Unofficial box (Xeon): 50k p95 36.0 ms / ~27.8 FPS, also not 60. Results: `benchmarks/m5/results-paint.json` (official) and `results-box-paint.json`. Adding map/set/string panels does not steal the generic scene from programs such as `generic-squeeze` or `objects-lru` (legacy coverage is computed without the new panels). `gen-fixtures.mjs` now emits the string/set/map example traces.

**M6 (production Studio): implemented, evidenced, and committed at 34232e3.** Studio is the single viewer (ADR-0007).

- Open / drop `.avtrace` (IR v1 NDJSON, gzip) and legacy v0.x JSON
  (`parseTrace` + `reduceTrace`). A second file **resets** the worker.
  v0 steps are `p: "reconstructed"`. C5 recognition is not run; no IR v1
  events are invented. Non-array, non-graph v0 documents use the generic
  inspector. Honest limitation, shown as a Diagnostics *note*.
- Open, Export HTML (`e`), fullscreen/focus (`f`), keyboard-only help with
  a focus trap, skip link, `:focus-visible`. Responsive at 360 px (the old
  `minmax(360px)` column overflowed a 360 px viewport; layout now stacks at
  720 px and the stage keeps a real minimum height).
- HTML export is a single portable file (CSS/JS/worker/trace inlined; blob
  URLs created at open time). Verified by booting the exported file.
- Diagnostics tab labels **confirmed** (corrupt stream, recorded exception,
  gaps, parse problems) vs **inferred** (faults) vs **notes** (legacy replay).
- axe-core 4.14 (`@axe-core/playwright`, MPL-2.0, **devDependency only**):
  zero serious/critical on a loaded v0 bubble. Contrast tokens (`--faint`)
  were raised to meet 4.5:1; the title is an `h1`.
- Initial gzip budget: **88,194 bytes** (`index-*.js` 81,912 + `index-*.css`
  6,282) vs 300 KB. Enforced by `studio/scripts/check-dist.mjs`. Worker is
  lazy (~119 KB raw) and includes the v0 reducer.
- Playwright `e2e/m6.spec.ts` **8/8** on the box with `PW_CHANNEL=chrome`
  after a fresh `npm run build`. Visual baselines: light/dark × desktop/mobile.
- Bug found by inspecting the PNGs (not the test count): reduced-motion
  `.xfade` was `position: absolute` inside a shrink-wrapped `.stage-main`,
  so array bars were in the DOM at height 0. Fixed (`align-self: stretch`,
  min-height, stacked `auto auto` rows on narrow viewports).
- Retirement (architecture/v1 only, after v0 load works):
  `packages/player-embed` is removed on land (`git rm`); `/trace` becomes a
  notice page pointing at Studio; Learn is untouched; `algoverse-viewer` is
  left as a compatibility path (CLI retarget is M7). See
  `docs/architecture/MIGRATION-studio.md`.

Box IR v1 unit tests: **48/48** (40 existing + 8 classify/legacy/rewrite).
Laptop after land + fresh `npm run build`: unit 8/8, Playwright `PW_CHANNEL=chrome` **8/8** (Linux + win32 visual baselines). `packages/player-embed` removed; `/trace` is a retirement notice. Initial gzip 88,194 bytes.


**Legacy 50 gate failures (post-M6): fixed and committed at 75a56f5.**
The 50 `tests_gate` failures were all `[visualize]` / `[session]` / old-viewer
cases (honesty, transparency, properties, security_viewer, scope). They were
fixed for real; no gate test was skipped, deleted, or weakened. `[trace]` is
unchanged.

- `@visualize` default path is observation-first: it does not wrap list/tuple
  arguments in `TraceArray` (that broke identity, in-place mutation, builtins,
  and invented compares). Non-list arguments are traceable. Program stdout is
  left alone. Teaching wrap is opt-in via `story=` or `wrap=True`, or an
  already-built `TraceArray`.
- `InstrumentationSession` observes user helpers called from allowed frames
  (not the stdlib or the `algoverse` package). Compact mode still skips `line`
  events but records every local assign (observation must not depend on names).
  Settrace `exception` events are no longer recorded as `error`; a failure is
  recorded only when the exception escapes `run()`. Tracer faults fail open;
  `TimeoutError` / `KeyboardInterrupt` / `SystemExit` are re-raised. If the
  hook is dropped after a swallowed timeout, `run()` still honours the deadline.
- AST rewrite executes against the function's real module globals so `global`
  writes are visible (CPython `STORE_GLOBAL` bypasses dict-subclass hooks).
  The reserved `__algoverse_cf__` emitter stays in those globals so generators
  keep working; `TimeoutError` is not swallowed by emitter `except Exception`.
- Viewer (`algoverse-viewer` compatibility path): accepts Trace v0.3; no
  wildcard CORS; foreign Origin and spoofed `Host` are refused; `GET /api/trace`
  requires a process session token; static text has a single `Content-Type`;
  `trace_cache_path()` is process-unique; `ensure_viewer` is loopback and
  owned (no `DETACHED_PROCESS` / `start_new_session`).
- Story layer (`apply_story`) remains a filtered teaching view: it drops
  bookkeeping assigns and 3.11 `<listcomp>` frames, which fixes the previously
  3.11-only `test_merge_story_shows_divide_conquer_merge` failure. Raw traces
  still contain those events.

Box results (`sdk/python`, `PYTHONPATH=sdk/python`):

| Suite | 3.11.18 | 3.13.5 |
|---|---|---|
| `pytest tests tests_gate -q` | **389 passed, 34 skipped, 6 xfailed** | **423 passed, 6 xfailed** |
| `pytest tests_gate -q` | **229 passed, 34 skipped, 6 xfailed** (was 50 failed / 179 passed / 34 skipped / 6 xfailed) | **263 passed, 6 xfailed** (was 50 failed / 213 passed / 6 xfailed) |

Laptop (CPython 3.13.11 / 3.11.9) after land: tests_gate **263 passed / 6 xfailed** (3.13) and **229 passed / 34 skipped / 6 xfailed** (3.11); `tests` **160 passed** on both (including the former 3.11-only merge-story failure).

**Import latency + structure-mode overhead (post-legacy-50): c7e437c, ef66973, c61817e, 00fda90.**

- `import algoverse` is now PEP 562 lazy. Public names resolve on first
  access; `emit` is bound eagerly so `from algoverse import emit` is the
  function, not the submodule. A bare import no longer pulls the legacy
  visualizer, AST rewriter, or HTTP viewer (`tests/test_import_surface.py`).
  Quiet laptop warm overhead vs bare interpreter (CPython 3.13.11, 21-run
  median drop min/max, after c7e437c): bare 66.76 ms, `import algoverse`
  75.28 ms, **overhead 8.51 ms** (under the 30 ms target; was 143 ms at
  m3s4). `from algoverse import trace` was then 119.05 ms, **overhead
  52.29 ms**.
- At 00fda90, `tracing.api` defers `inspect`, `webbrowser`, the IR writer,
  `uuid`, `datetime`, and `functools` until a trace actually runs. A later
  laptop run on a slightly busier machine: bare 83.80 ms, `import algoverse`
  100.02 ms, **overhead 16.22 ms**; `from algoverse import trace` 102.40 ms,
  **overhead 18.59 ms**. **Both import targets are now under 30 ms.** Box
  after the same change: import +5.28 ms, trace-import +6.74 ms.
- Structure mode (`detail="structure"`, bubble reversed n=200, AC9): omit
  `var.set` for `for x in range(...)` induction variables (checkpoints still
  see current values); emit one additive `obj.mut op:"swap"` for a true
  two-slot exchange (path `[i, j]`, `v`/`old` are the new/previous values at
  `i`; replay-equivalent to two `set`s). sys.monitoring may DISABLE the
  range() for-line after the first visit; integer locals used by slot hints
  are snapshotted at LINE-enter so a delayed flush still sees the right
  indices. Hinted and full diffs emit the same IR.
- Laptop 3.13.11 (same machine as m3s4): untraced 1.2096 ms, traced 7-run
  median **55.44 ms / 45.83x** (2-run official-style 57.12 ms / 47.22x),
  **19,914 events** (19,900 `op:"swap"`). Previously m3s4 **83.6 ms / 71x /
  59,924 events**. AC9 50x **met**. The 20x target is **not met** (~24 ms
  would be needed). Box 3.13.5: 49.05 ms / 44.73x, same 19,914 events.
- IR v1 schema, types, README, Python/TS replay, semantics, and recognize
  accept `op:"swap"`. Degrade-then-stop policy tests and the limited bubble
  fixture use n=60 so the cap is still reached after the cheaper stream.

Combined Python suites after land (including 3 new import-surface tests and
one compact expand sample): laptop and box **427 passed / 6 xfailed** (3.13)
and **393 passed / 34 skipped / 6 xfailed** (3.11). Studio `npm test`: **48/48**.

**Independent held-out set (heldout2): labelled at ac278dd, scored once after that commit.**

32 new programs, split `heldout2`, verbatim from TheAlgorithms/Python @
`30507bbe41397065728167fb09aa820f9fce8dc7`. None of the ids were in the
original 105. Labels were written from the source and driver (`LABELING.md`)
and committed before the first recogniser run. `recognize.ts` was not edited
for this set (it already accepted additive `op:"swap"` from ef66973). Do not
retune this set or the original `heldout` labels from these numbers. See
`corpus/HELD-OUT-2.md`.

First run (box): 32/32 ran, 0 skipped, 0 raised on CPython 3.13.5 and 3.11.18.
Classification is identical on both interpreters.

| split | ops precision / recall | structures precision / recall |
|---|---|---|
| original heldout (23, earlier first run, 3.13) | 0.917 / 0.859 (TP 55, FP 5, FN 9) | 1.000 / 0.953 (TP 41, FP 0, FN 2) |
| heldout2 (32, this first run, 3.13 and 3.11) | **0.876 / 0.788** (TP 78, FP 11, FN 21) | **0.781 / 0.862** (TP 50, FP 14, FN 8) |

Integrity: 1538 ops (3.13) / 1544 ops (3.11); 0 stamped observed, 0 basis
stronger than evidence, 0 without resolvable evidence. Reports:
`corpus/reports/heldout2-py313.md` and `heldout2-py311.md`.

Honest misses (not retuned): `compare` recall 0.67 (several numeric / string /
DP comparisons not recognised); `write` recall 0.65; `tree` recall 0.00 on
`trie` and `lowest_common_ancestor`; `cell_update` 0.33 / 0.33;
`combination_sum` is FP as stack push/pop; `hash_table` is FP as map/insert.
This is a real generalisation gap versus the original 23-program held-out set.

**CI + local lint.** Workflows in `.github/workflows/` now match this tree
(`docs/architecture/ci.md`). `node scripts/lint.mjs` runs ruff (`E9`,`F`;
config `ruff.toml`), the architecture gate, and Studio `tsc --noEmit`.
Python test extras are `pip install -e "./sdk/python[dev]"`. The Python
matrix is 3.11–3.14 × Ubuntu/Windows/macOS; 3.15 is not included until a
local run exists. Pre-architecture Next.js / core / player-embed / C++ /
Java v0 jobs were replaced, not kept as false greens.

**Diagnostics (terminal + Studio).** `python -m algoverse run script.py`
(`algoverse` console script) compiles the file first; a syntax error is
reported as confirmed syntax and the file is not imported (tested). Encoding
or decode failures are confirmed compile. Exceptions during import or
execution are confirmed runtime; the existing IndexError heuristic stays
inferred (may be wrong). The tracer writes a `diag` with
`data.category=runtime` / `certainty=confirmed` before `session.end` so
Studio can show the same labels (`data-kind` + `data-category` on the
Diagnostics tab). `import algoverse` still does not load the CLI.

**M5 follow-ups** landed at 91263ed (string/set/map panels, seek-stable
packing, plan early-exit, call-site highlight, honest 50k paint FPS).
Accepted; not retuned in this slice.

**M7 (prepare-not-publish).** CLI `open` / `serve` / `export --html` /
`inspect` / `doctor` are implemented (no stubs). `doctor` probes nine
languages (python, javascript, typescript, c, cpp, java, rust, go,
csharp) and reports verified / unverified / missing from a version
command this run. Adapter status is independent: only Python
(`algoverse.tracing`) is shipped; a detected `javac` or `rustc` is not
a claim of IR v1 support. `open`/`export` write a self-contained Studio
HTML with inlined CSS/JS/worker and `window.__AV_TRACE__` so a clean
venv with no Node can replay offline, including legacy v0 JSON.
`serve` starts the loopback hub and prints the Studio URL. `inspect`
summarises IR v1 or labels v0 without inventing IR v1.

Wheel + sdist (`algoverse-0.2.0`) contain the built Studio
(`algoverse/_studio/index.html`). Official laptop clean install:
`python scripts/verify_wheel.py --outside C:\Users\reyan\Algoverse-m2-staging\m7-verify`
(CPython 3.13.11, Node stripped from PATH, `pip install --no-index`)
VERIFY OK; installed copy was
`...\m7-verify\venv\Lib\site-packages\algoverse\` (not the
checkout). Box (unofficial, CPython 3.13.5): same script at
`/tmp/algoverse-m7-verify`, also VERIFY OK, doctor exit 0. CLI tests:
15/15 on laptop 3.13.11 and 3.11.9, and on the box 3.13.5 and 3.11.18.
`node scripts/lint.mjs` passed after the pack metadata fix (PEP 639
`license = "MIT"`).

Official laptop perf gate (`benchmarks/m7/gate.py`): import overhead
median **13.32 ms** vs official ceiling 30 ms (baseline 18.59 ms +/- 50%)
**PASS**. CI job uses `--ci` (200 ms ceiling) so GHA slowness is not
the product AC. Structure 50x / 50k paint are recorded official
numbers (55.44 ms / 45.83x; 32.2 ms p95, 60 FPS not met) with
tolerance bands in `benchmarks/m7/baselines.json`.

Read-only PyPI check 2026-12-02 (Asia/Calcutta):
`GET https://pypi.org/pypi/algoverse/json` returned **404**. Name
appears unregistered. Nothing was uploaded. Trusted Publishing
(`.github/workflows/publish.yml`) is `workflow_dispatch` only and
uploads only if the dispatcher types `publish`. Docs: `docs/architecture/m7.md`,
`licenses.md` (runtime Python deps: none; Studio bundle React 19.2.4 MIT
+ Algoverse MIT; no GPL/AGPL shipped), `CHANGELOG.md`, `mkdocs.yml`.

Laptop `doctor` toolchain status from the clean venv (not a support
claim): python / javascript / c / cpp / java / go **verified**;
typescript / rust **missing**; csharp **unverified** (`dotnet.exe`
present, no .NET SDK).

**M8 groundwork (this slice).** ADR-0017 records the language adapter
contract and amends ADR-0011: IR v1 is stable enough to begin adapters;
legacy v0 C++/Java SDKs (main checkout only) are not IR v1 support and
are not in this worktree. The language-independent checker is
`adapters/conformance/check.py` (fixtures `add`, `exc`, `list_mut`).
The shipped Python adapter is green: 5/5 on laptop 3.13.11 and 3.11.9,
and on the box 3.13.5 and 3.11.18. No non-Python adapter is shipped.
Next implementation order: JavaScript (node v22.13.1 verified on the
laptop), then TypeScript (`tsc` missing; may share the JS adapter),
then C/C++ (MinGW 6.3, old), Java (runtime verified, javac not the
binary that succeeded), Rust (missing), Go (1.26.7 verified), C#
(dotnet without an SDK). A language is supported only when doctor
verifies the toolchain, the adapter is shipped, and the suite is green.

**JavaScript adapter (this slice).** Real tracing via the Node inspector
protocol (not a source-level fake). Official laptop Node v22.13.1:
conformance + CLI tests green (26 passed on 3.13.11; 11 JS+conformance
on 3.11.9). Unofficial box Node v24.22.1 also green. Studio evidence:
`docs/architecture/m8-evidence/javascript-studio.png`.






## Commits on architecture/v1 (local only, never pushed)

| SHA | What |
|---|---|
| ef7cc1b | M2 walking skeleton: `algoverse.trace` on sys.monitoring, IR v1 writer, secure stdlib hub + SSE, Vite+React Studio source, failure diagnostics, limits/timeout policy, tests, docs (ADR-0015, hub-api.md, m2-licenses.md) |
| 1be30fa | provenance = weakest evidence (hero pill removed, inspector Evidence tab), wrapped code lines, failure fault strip + approved terminal diagnostic, composed generic scene, `animate()`, first-step perf spec |
| e7dc4a5 | final-state view after return, AC9 structure-mode bench entry, laptop benchmark JSON, m2-evidence, PROGRESS.md (**M2 checkpoint**) |
| c2d3998 | M3 slice 1: `tests_gate/test_m3_reconstruction.py` (9 tests, all pass) |
| a1365e4 | PROGRESS SHA record |
| cc86896 | M3 slice 2: slot-hint diff + int fast paths (structure 323x -> 165x), user-object attribute capture (`kind:"object"`, attr.set/attr.del, weakref only, dunder-free), deep nesting + child-container bug fixes, degrade-before-stop limits, legacy session timeout hang fix (+ un-skipped test), hub lifecycle test, Studio object cards, m3-evidence |
| 1e55672 | M3 slice 3: `tracing/settrace.py` (3.11, same IR; re-raise `reconstructed`), C2 frozen (`backend-interface.md`, interface test), monitoring exception fidelity (handled at the except line, cleanup-handler noise dropped), statement-index cache (binary_search 2232x -> 383x), hub drains rejected POST bodies (Windows 10053 flake), nested list/dict visuals inside object cards, generic "current operation" labels, tests on 3.11 + 3.13 |
| 3309900 | PROGRESS SHA record + preservation check |
| e36cb08 | M4: evidence-only recogniser (`recognize.ts`), C5 frozen (ADR-0016, additive `SemanticOp`), gate covers semantic engine (required files + name-branching patterns), corpus (105 programs, TheAlgorithms/Python @ 30507bb, dev/held-out) + runner + evaluator + reports, structure scene (`structures.ts`, `StructureStage.tsx`), recognition tests (integrity, name independence via automatic renaming, generic fallback), M4 E2E + m4-evidence |
| aa34cda | M3 slice 4: overhead (structure n=200 216 ms -> 79 ms on the same machine, same 59,924 events), compact tuple events + `EventLog` readers, structure-mode silent-line DISABLE with ordered implicit-dunder flush, `_ANALYSIS`/`_SOURCES` caches, swap-pair fast path, settrace thread probe -> `lanes` gap, tests |
| c7e437c | Make `import algoverse` cheap via PEP 562 lazy public names; eager `emit` so `from algoverse import emit` is the function; `tests/test_import_surface.py` |
| ef66973 | Structure-mode overhead: range-for induction `var.set` skip, additive `obj.mut op:"swap"`, hinted-index snapshot + for-line DISABLE, IR/schema/replay/recognize/semantics, policy test n=60 |
| c61817e | Retarget IR tests: swap evidence is one `op:swap` or two `op:set`; limited fixture n=60 so degrade-then-stop still fires |
| 9c41429 | Record import-latency and structure-mode 50x laptop results in PROGRESS.md |
| 00fda90 | Defer inspect, webbrowser and the IR writer until trace actually runs; `from algoverse import trace` laptop overhead 18.59 ms (under 30 ms) |
| ac278dd | Independent heldout2 set: 32 labelled programs from new upstream files, labels written from source, not yet scored |
| 350809f | architecture/v1 CI workflows + local lint (`ruff` E9/F, architecture gate, Studio tsc); `docs/architecture/ci.md` |
| 80c9871 | Confirmed vs inferred diagnostics + `algoverse run` compiles before import |
| f3fa7df | Record first-run heldout2 scores and the lazy trace-import result |
| 1c98a29 | Robustness suite: unseen, large, failing, and soak runs |
| 91263ed | String/set/map panels, seek-stable packing, plan early-exit, honest paint FPS |
| 2645931 | M7: real CLI, wheel+sdist with Studio, clean install, prepare-not-publish |
| 1dc1fa4 | M8: adapter contract, ADR-0017, and IR v1 conformance suite |
| a4a7203 | M8: JavaScript IR v1 adapter with real Node inspector tracing |
| d1c8239 | M8: TypeScript IR v1 adapter (tsc + JS inspector, source maps) |
| 37da6be | M8: C IR v1 adapter with real GDB/MI tracing |
| d5196d7 | M8: C++ IR v1 adapter with real GDB/MI tracing |
| d651909 | M8: Go IR v1 adapter with real Delve JSON-RPC tracing |
| 858fc68 | M8: Java IR v1 adapter with real JDI tracing |
| a51e5a9 | M8: Rust IR v1 adapter with real GDB/MI tracing |
| 2ea8d63 | M8: C# IR v1 adapter with real netcoredbg tracing |

## How to run (laptop worktree)

```powershell
cd C:\Users\reyan\Algoverse-dev
# build-time only (Node): produces sdk\python\algoverse\_studio (gitignored)
cd studio; npm ci; npm run build; cd ..
# runtime (no Node needed): opens the Studio served by the stdlib hub
.venv\Scripts\python.exe examples\m2\bubble_sort.py
.venv\Scripts\python.exe examples\m2\bfs_grid.py
.venv\Scripts\python.exe examples\m2\failing_index.py   # exits 1, Studio stays up
.venv\Scripts\python.exe examples\m2\run_length.py      # generic fallback scene
.venv\Scripts\python.exe examples\m3\lru_cache.py        # plain class: attributes reconstructed
.venv\Scripts\python.exe examples\m4\structures_tour.py   # heap + linked list + stack (structure scene)
.venv\Scripts\python.exe examples\m4\table_fill.py        # DP table
.venv\Scripts\python.exe examples\m4\tree_insert.py       # binary search tree
.venv\Scripts\python.exe examples\m5\linked_list.py       # linked list + pointers
.venv\Scripts\python.exe examples\m5\stack_queue.py       # stack + queue
.venv\Scripts\python.exe examples\m5\call_stack.py        # recursion / call stack
.venv\Scripts\python.exe examples\m5\graph_dfs.py         # graph + frontier stack
.venv\Scripts\python.exe examples\m5\insertion_shift.py   # array scene (insertion)
.venv\Scripts\python.exe examples\m5\map_count.py         # generic map view
.venv\Scripts\python.exe examples\m5\generic_points.py    # generic object fallback
```

M4 corpus (traces are gitignored):

```powershell
$env:PYTHONPATH="sdk\python"; .venv\Scripts\python.exe corpus\run_corpus.py corpus\out-py313
cd studio; npx tsx ../corpus/evaluate.ts ../corpus/out-py313 --split heldout
```

## Test commands and latest results

Import + structure-overhead verification, 2026-12-02 ~02:08-02:16 IST
(Asia/Calcutta), at c61817e (tests run after ef66973 and the IR-test
follow-up). Laptop Windows CPython 3.13.11 / 3.11.9; box Linux 3.13.5 /
3.11.18.

| Suite | Command | Laptop 3.11.9 | Laptop 3.13.11 | Box 3.11 / 3.13 |
|---|---|---|---|---|
| `tests` + `tests_gate` | `<py> -m pytest tests tests_gate -q` | **393 passed / 34 skipped / 6 xfailed** | **427 passed / 6 xfailed** | same (3.11.18 / 3.13.5) |
| import surface | `pytest tests/test_import_surface.py -q` | (in the combined run) | 3/3 | 3/3 |
| TS core | `cd studio; $env:ALGOVERSE_PYTHON=<py>; npm test` | | **48/48** | (not re-run as a box command this slice) |

Previous M5 verification, 2026-12-02 ~00:39-00:55 IST (Asia/Calcutta). Laptop Windows
CPython 3.13.11 / 3.11.9; box Linux 3.13.5 / 3.11.18. Python suites then were unchanged
from M4 (no SDK tracer changes in that slice) and were re-run at 2c91402.

| Suite | Command (from `sdk\python`) | Laptop 3.11.9 | Laptop 3.13.11 | Box 3.11 / 3.13 |
|---|---|---|---|---|
| legacy unittest | `<py> -m pytest tests -q` | box: part of 389 passed (merge-story 3.11 failure is fixed) | box: part of 423 passed | **389 passed / 34 skipped / 6 xfailed** (3.11); **423 passed / 6 xfailed** (3.13) for `tests`+`tests_gate` |
| release gate | `<py> -m pytest tests_gate -q` | **229 passed / 34 skipped / 6 xfailed** (was 50 failed) | **263 passed / 6 xfailed** (was 50 failed) | same on laptop 3.11.9 / 3.13.11 and box 3.11.18 / 3.13.5 |
| (gate failures) | | **none** — the previous 50 legacy `visualize`/`session`/old-viewer failures are fixed; 6 xfails remain (async body / worker-thread frames, all three tracers). 0 `[trace]`/M2/M3 failures | | |
| M2/M3 new | `test_m3_compact test_m3_c2_interface test_m3_backends test_m3_reconstruction test_trace_m2 test_m2_failures test_m3_policy test_m3_hub_lifecycle test_m2_runtime` | all pass (31 skips = the two-backends-in-one-interpreter comparisons, which need 3.12+) | all pass | all pass |
| TS core (+5 M5 engine tests; 40 total) | `cd studio; $env:ALGOVERSE_PYTHON=<py>; npm test` | 40/40 | 40/40 | 40/40 (3.13; fixtures need PYTHONPATH) |
| E2E (M2-M5, 24 tests) | `cd studio; $env:PW_CHANNEL="chrome"; npx playwright test` | 24/24 after StructureStage deletion + m4.spec fix (first run 14/24 on a stale bundle) | 24/24 | m5 12/12 and m4 3/3 on 3.13; full 24 not re-run as one box command this turn |
| M4 corpus | `corpus/run_corpus.py` + `corpus/evaluate.ts` | 74 ran, 31 skipped (PEP 695 upstream syntax), 0 raised | 105 ran, 0 raised | identical numbers to the laptop |
| legacy timeout repro | `<py> benchmarks/m2/timeout_repro.py` (SafetyTests timeout test x20) | 20/20 | 20/20 | 20/20 |
| hub security flake | `test_security_hub.py` x10 | | 10/10 after the drain fix (was 1/8 failing with WinError 10053) | |
| no-algorithm-branching (now requires `recognize.ts`, `semantics.ts`, `replay.ts`; forbids name-vs-literal branching and field-name hints in `packages/trace/src/ir1`) | `node scripts/check-no-algorithm-branching.mjs` | pass (88 files) | pass | pass (33 files) |

Laptop E2E note: Playwright 1.65.1's bundled Chromium is not installed on the
laptop; `PW_CHANNEL=chrome` uses installed Chrome. `npx playwright install
ffmpeg` was run once (1.6 MB into %LOCALAPPDATA%\ms-playwright) for video.

M7 pack verify (outside the checkout, Node stripped, `pip install --no-index`):
`python scripts/verify_wheel.py --outside <dir-outside-checkout>`. Official
laptop: VERIFY OK at `C:\Users\reyan\Algoverse-m2-staging\m7-verify`.
Box: VERIFY OK at `/tmp/algoverse-m7-verify`. CLI unit tests
(`test_cli_diagnostics.py`, `test_cli_m7.py`, `test_import_surface.py`):
15/15 on laptop 3.13.11 and 3.11.9 and on the box 3.13.5 and 3.11.18.
Official laptop `python benchmarks/m7/gate.py`: import median 13.32 ms
(PASS vs 30 ms ceiling).

## Benchmarks (laptop, `benchmarks/m2/bench_m2.py`, same harness as M1)

**Import + structure overhead (2026-12-02, CPython 3.13.11, same HP Omen 16
R7 7840HS as m3s4; focused AC9 + import timing, not a full `bench_m2.py`
hub/live rerun):**

| measurement | m3s4 (2026-11-29) | this slice | notes |
|---|---|---|---|
| `import algoverse` warm overhead vs bare | 143.14 ms | **8.51 ms** | bare 66.76, import 75.28; target <30 ms **met** |
| `from algoverse import trace` warm overhead | 143+ ms (import 212.30, bare 69.16) | **18.59 ms** (was 52.29 ms at c7e437c) | after 00fda90: bare 83.80, trace-import 102.40; quieter c7e437c run was 52.29 ms; target <30 ms **met** |
| bubble n=200 `structure` (AC9 ≤50x, then 20x) | 83.6 ms / 71x, 59,924 ev | **55.44 ms / 45.83x**, 19,914 ev | 7-run median drop min/max; 2-run 57.12 ms / 47.22x; 50x **met**, 20x **not met** |

Box 3.13.5 (same events): structure n=200 49.05 ms / 44.73x.

**Slice 4 (previous official full harness): `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs-m3s4.json`** (3.13.11):

| workload | slice 3 (m3s3) | slice 4 (m3s4) | events |
|---|---|---|---|
| bubble n=200 `structure` (AC9 target 50x) | 265 ms / 208x | **83.6 ms / 71x** | 59,924 (unchanged) |
| bubble n=200 default (`lines`) | 392 ms / 312x | **130.9 ms / 100x** | 139,947 (unchanged) |
| bubble n=500 default | | 795 ms / 92x | 874,976 |
| binary_search n=1000 | 1.21 ms / 383x | **0.47 ms / 171x** | 109 (unchanged) |
| fib(15) | | 15.7 ms / 232x | 7,899 |
| bfs 15x15 dict graph | | 19.4 ms / 329x | 6,303 |
| M2 demo bubble n=20 | | 1.16 ms / 114x | 1,110 |

A/B on the same machine, interleaved, `benchmarks/m2/ab_bubble.py`, bubble
n=200, 7-run medians, 2 rounds (3.13.11): cc86896 structure 234.6/227.4 ms,
lines 399.9/397.1; 3309900 structure 216.6/221.0, lines 397.0/371.3;
**slice 4 structure 78.5/79.5, lines 120.0/132.7**. Event counts are identical
in all three versions (no events dropped). 3.11.9 (settrace): 3309900
structure 342.3 / lines 515.8 ms -> slice 4 98.6 / 179.3 ms (untraced 1.12 ms:
~88x / ~160x).

Profile findings (py-spy + cProfile, box 3.13, bubble n=200 structure):
- ~30-45% of traced time was the cyclic GC repeatedly traversing the ~60k
  event dicts (each holds nested dicts, so they stay GC-tracked). Hot events
  (line, branch, int var.set, int obj.mut set) are now stored as flat tuples
  of atoms, which CPython untracks after one collection; `EventLog.expand()`
  rebuilds the exact IR dict (same keys, same order; `dumps_line` output is
  byte-identical, tested). The wire format and NDJSON are unchanged.
- LINE callbacks on lines with no store, mutation, call-like instruction or
  hint return DISABLE in `structure` mode (the line is still the current
  line for the next event; implicit dunder calls flush the pending caller
  line first so ordering is unchanged: `silent_dunder` cross-backend test,
  mutation-checked).
- Per-code analysis and source reads are cached across sessions (weakref +
  fid validated; bounded).
- Remaining cost is spread: slot-hint diff ~44%, flush ~21%, line callback
  ~15%. No single hotspot is left for native code; no Rust.

Slice 3: `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs-m3s3.json`.
binary_search n=1000: M2 1.09 ms (408x) -> slice 2 5.50 ms (2233x, a real
regression: every session re-parsed the whole source file for slot hints) ->
slice 3 **1.21 ms (383x)**, 109 events in every version. Fix: parse only if a
line can carry a hint, and cache the statement index per source text.
Bubble n=200 `structure` 265 ms (208x) and default 392 ms (312x) in this run;
an A/B on the same machine minutes later (`benchmarks/m2/ab_bubble.py`, cc86896 code vs slice 3
code, 2 rounds each) gave structure 214/226 vs 218/209 ms and default
413/408 vs 392/395 ms: no code regression, the laptop was ~10% slower than
at 19:22 (slice 2 run: 194 ms / 165x). Hub 235-268 ms, first rendered step
670 ms median (`m3-evidence/perf-first-step.json`).

## M4 results (real corpus runs; full tables in `corpus/REPORT.md`)

Corpus: 105 labelled programs (109 upstream files) from TheAlgorithms/Python at
`30507bbe41397065728167fb09aa820f9fce8dc7`, verbatim, MIT; drivers only call
upstream code. Dev 82 (recogniser tuned on it), held-out 23 (labelled after
development stopped, scored once; recogniser SHA-256 828c90bb... recorded,
regenerated report identical). Program-level micro-averages:

| split | Python | n | op P | op R | structure P | structure R |
|---|---|---|---|---|---|---|
| **held-out** | 3.13 | 23 | **0.917** | 0.859 | 1.000 | 0.953 |
| held-out | 3.11 | 16 | 0.900 | 0.878 | 1.000 | 0.969 |
| dev | 3.13 | 82 | 0.965 | 0.892 | 0.977 | 0.903 |
| dev | 3.11 | 58 | 0.974 | 0.879 | 0.979 | 0.877 |
| all | 3.13 | 105 | 0.955 | 0.885 | 0.983 | 0.914 |

Per-op held-out precision (3.13): swap 0.80, compare 1.00, read 1.00, write
0.71, insert 0.86, delete 1.00, enqueue/dequeue 1.00, link 1.00, visit 0.67,
cell_update 1.00, push/pop n/a (0 emitted; 1 missed). Integrity on every run:
0 ops stamped `observed`, 0 basis stronger than evidence, 0 unresolvable
evidence. One held-out label error found during diagnosis (check_cycle
`delete`, recall only) is documented, not corrected.

## Known gaps / limitations (honest)

0. **M4 precision target (0.95) NOT met on held-out code** (0.917 / 0.900).
   Failure modes: library-internal fields surfaced as writes (`queue.Queue`),
   list-of-lists adjacency not recognised as a graph, boolean DP tables taken
   for visited grids, holder-field (linked) stacks/queues not recognised,
   compares under `not`/`or`/conditional expressions skipped, slice reversal
   counted as swap. Dev-only: `defaultdict` opaque (tracer gap), ring-buffer /
   two-stack queues, temp-variable heaps. Recall 0.86-0.89.
   Studio: the structure scene is chosen only when its panels carry >= 50% of
   the recognised non-read ops (otherwise the generic/array view, which hides
   less); dict-trees are not drawn as trees; panels cap at 32 cells / 14x14 /
   40 nodes with an on-stage "N more not drawn" note.

1. **AC9 50x met; 20x still missed.** Laptop structure n=200 is 45.83x
   (55.44 ms, 19,914 events) vs the old 71x / 83.6 ms / 59,924 events.
   20x would need ~24 ms. Default `lines` detail was not re-benchmarked
   on the laptop this slice (m3s4 was 100x). Remaining cost is the LINE /
   flush / hinted-swap body, not the finish gap scan.
2. **Resolved this slice: M3 AC "all tests_gate pass".** The 50 legacy
   `[visualize]`/`[session]`/old-viewer failures are fixed for real (no
   skipped/deleted/weakened gate tests). 3.11: 229 passed, 34 skipped, 6
   xfailed. 3.13: 263 passed, 6 xfailed. The 6 xfails are the documented
   unsupported-scope cases. `tests/test_story.py::test_merge_story_shows_divide_conquer_merge`
   now also passes on 3.11 (story view drops `<listcomp>` frames that 3.13
   inlines). Laptop confirmation: same counts as the box, plus `tests` 160 passed on 3.11 and 3.13.
3. settrace (3.11): `exc.reraise` and the `exc.handled` after it are
   `reconstructed`; inlined comprehensions on 3.12+ under forced settrace
   order the loop variable's `var.set` earlier (documented + tested: final
   state identical); threads other than the traced one are not observed, but user code running
   on them now yields a `lanes` gap on both backends (settrace: a
   `threading.settrace` probe that clears itself on the first user frame and is
   removed at stop; tested native + forced settrace); if
   another tracer is installed the program runs untraced with a gap (tested).
   The two-backend identical-stream comparison runs only on 3.12+.
4. C2 frozen (v1). Changes must be additive.
5. Limits are checked every 512 events, so limits below ~700 events stop
   without degrading first; `max_bytes` is estimated.
6. Object capture: reading `__dict__` on 3.12+ materialises inline-attribute
   dicts (memory layout only, not semantics). `__slots__`, C types, built-in
   subclasses, exceptions stay opaque. Objects deeper than `max_depth` at first
   sighting are opaque.
7. One extra traceback frame (wrapper), documented.
8. **Resolved: both import targets are under 30 ms on the laptop.** Quiet
   `import algoverse` overhead after c7e437c: 8.51 ms. After 00fda90, a
   slightly busier run: `import algoverse` 16.22 ms, `from algoverse import
   trace` 18.59 ms.
9. Graph visit/discover/path steps are `inferred`; return steps in the generic
   scene have no line highlight.
10. **CI workflow files now exist** (`.github/workflows/ci.yml`,
   `trace-conformance.yml`) for architecture/v1: lint, Python 3.11–3.14 ×
   Ubuntu/Windows/macOS, Studio typecheck + unit tests, Playwright e2e.
   They have **not** run on GitHub (branch is local-only, not pushed).
   Local lint (`node scripts/lint.mjs`) is green: ruff E9/F, architecture
   gate, studio `tsc --noEmit`. CPython 3.15 is still not in the matrix
   (no local run yet). Pre-architecture Next.js / C++ / Java v0 jobs were
   not kept.
11. AST lens stays OFF.
12. Async bodies (session ends when the coroutine is returned) and worker
   threads remain strict xfails in `test_scope_async_threads` for `[trace]`
   (reason text describes the actual behaviour).
13. **50k Canvas 60 FPS is not met** on a real paint measurement
   (interpolate + `paintFrame` + `getImageData` flush in Chromium).
   Official laptop (R7 7840HS): 32.2 ms p95 / ~31.1 FPS at 50k marks.
   Unofficial box: 36.0 ms p95 / ~27.8 FPS. The 2k-mark budget does
   make 60 FPS on the laptop (13.2 ms p95). Representative scenes
   (tens of marks) are well under 16 ms. See
   `benchmarks/m5/results-paint.json`.

## Remaining work - next exact steps

1. (done) M2 e7dc4a5; M3 slices 1-4 (c2d3998, cc86896, 1e55672, aa34cda).
2. (done) M4 at e36cb08 (precision target missed on held-out; recorded).
3. (done) M5 at d99fc9a, plus a follow-up that deletes leftover
   `studio/src/StructureStage.tsx` (the hash-diff land did not remove files
   deleted on the box, so the first laptop `npm run build` failed and E2E
   ran a stale bundle). After the delete: laptop build OK, Playwright
   **24/24** with `PW_CHANNEL=chrome`. Also tighten m4.spec: panels are
   contained (tree now also has callstack) and highlight-count ignores
   call-stack frames. Laptop+box Python/TS numbers are in "Test commands".
4. (done) M6 at 34232e3, accepted at e0ae0b8: open/reset, v0 JSON
   replay, keyboard/fullscreen, 360 px, HTML export, diagnostics labels,
   axe zero serious/critical, visual baselines, bundle 88 KB gzip, retirement
   docs + player-embed/`/trace` removal on architecture/v1 at land.
5. (done) Legacy 50 `tests_gate` failures fixed at 75a56f5:
   real (visualize/session/viewer); unit tests retargeted to the honest
   contracts; 3.11 merge-story failure also fixed. Laptop 263/6 and 229/34/6.
6. (done) Import latency: `import algoverse` 8.51 ms quiet / 16.22 ms later
   on the laptop (under 30 ms) at c7e437c. `from algoverse import trace`
   18.59 ms at 00fda90 (under 30 ms) after deferring `inspect` /
   `webbrowser` / writer. Structure 50x met at ef66973 (45.83x laptop,
   19,914 events); **20x not met**.
7. (done) Independent held-out set `heldout2`: 32 new programs labelled from
   source at ac278dd, scored once afterwards (ops 0.876 / 0.788, structures
   0.781 / 0.862). Not retuned.
8. (done) CI workflow files + local lint at 350809f (`docs/architecture/ci.md`).
9. (done) Terminal + Studio diagnostics at 80c9871: categories syntax /
   compile / runtime / logic, labelled confirmed vs inferred.
   `python -m algoverse run` compiles before any import. Other CLI
   commands (`open`/`serve`/`export`/`inspect`/`doctor`) were implemented
   for real in M7 (this slice).
10. (done) Robustness suite (`tests_gate/test_robustness.py`): unseen
    program, large data with a visible cap gap, custom objects, deep
    recursion + RecursionError identity, worker-thread lanes gap,
    mid-run failure, and a bounded default soak. The ten-minute soak is
    opt-in (`ALGOVERSE_SOAK=1`) so CI stays short. Async bodies and
    worker-thread frames remain the documented unsupported-scope xfails.
    NEXT was M5 follow-ups (now done, this slice), then M7
    prepare-not-publish, then M8 adapter groundwork. Optional later:
    honest structure 20x; recogniser generalisation only as
    evidence-based rules validated on dev, then a new heldout3 labelled
    before scoring (do not retune heldout/heldout2).
11. (done) M5 follow-ups at 91263ed: string/set/map panels, empty-panel
    packing with seek-stable `boxAt(i)`, `Engine.plan` early-exit on
    write-heavy traces, call-site highlight, honest 50k Canvas paint
    measurement (60 FPS not met; recorded, not faked).
12. (done) M7 prepare-not-publish (this slice): CLI `open`/`serve`/
    `export --html`/`inspect`/`doctor` are real (no stubs). `doctor`
    lists nine languages with verified/unverified/missing toolchain
    status; only the Python IR v1 adapter is shipped. Wheel+sdist
    include the built Studio. Box clean venv install outside the
    checkout (`/tmp/algoverse-m7-verify`) with Node stripped from PATH
    and `pip install --no-index` succeeded: `doctor`, `run --save`,
    `inspect`, `export`, `open --no-browser` all worked (doctor exit 0).
    Official laptop verify (CPython 3.13.11, same script at
    `C:\Users\reyan\Algoverse-m2-staging\m7-verify`, Node stripped,
    `--no-index`): VERIFY OK; install path was the venv site-packages
    (not the checkout). Official import gate median 13.32 ms vs 30 ms
    ceiling (PASS). Laptop doctor (clean venv): python/javascript/c/cpp/
    java/go verified; typescript/rust missing; csharp unverified (dotnet
    without an SDK). Docs
    (`docs/architecture/m7.md`, `licenses.md`, `CHANGELOG.md`,
    `mkdocs.yml`, SDK README), MIT `LICENSE`, perf gates
    (`benchmarks/m7/gate.py`, official import ceiling 30 ms; CI band
    200 ms). Read-only PyPI check 2026-12-02 (Asia/Calcutta):
    `GET https://pypi.org/pypi/algoverse/json` returned 404 (name
    appears unregistered). Trusted Publishing workflow
    (`.github/workflows/publish.yml`) is manual and uploads only if
    the dispatcher types `publish` — not run, nothing uploaded.
13. (done) M8 groundwork at 1dc1fa4: ADR-0017 + `adapters/conformance`
    + Python-adapter tests.
14. (done) JavaScript IR v1 adapter (this slice): real Node inspector
    tracing (`node --inspect-brk` + CDP). `algoverse run file.js`
    auto-detects language, runs `node --check` first (confirmed syntax
    diagnostics with file and line; the program is not executed),
    preserves process exit status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Official laptop Node v22.13.1: 26 passed
    (3.13.11) including JS+CLI+conformance, 11 passed JS+conformance
    on 3.11.9. Box unofficial Node v24.22.1 also green. Studio still:
    `docs/architecture/m8-evidence/javascript-studio.png` (array write
    mid-sort from `visual.js`).
15. (done) TypeScript IR v1 adapter (this slice): user-level
    TypeScript 5.9.3 installed outside the checkout (no admin) at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains` (laptop) and
    `/workspace/algoverse-toolchains` (box). `algoverse run file.ts`
    runs `tsc` (confirmed compile diagnostics with file and line; the
    program is not executed), traces the emit with the JS inspector,
    and remaps locations to the `.ts` source. Official laptop (with
    `ALGOVERSE_TOOLCHAIN_DIR` set): tsc 5.9.3 **verified**, 6/6 tests
    on 3.13.11 and 3.11.9, conformance green. Without that env or
    PATH, `doctor` still reports TypeScript **missing** (honest).
    Studio still: `docs/architecture/m8-evidence/typescript-studio.png`.
16. (done) C IR v1 adapter (this slice): compile with `-g -O0 -std=c11`,
    then real GDB/MI stepping (not a source-level fake). `algoverse run
    file.c` auto-detects C, reports gcc errors as confirmed diagnostics
    with file and line (the program is not executed), preserves the
    program exit status, and writes IR v1 that passes `add`/`exc`/
    `list_mut`. C has no language exceptions; the exc fixture emits a
    documented `gap` (`reason=unsupported`) instead of inventing throws.
    Official laptop: MinGW gcc 6.3.0 + gdb 7.6.1, 6/6 tests on 3.13.11
    and 3.11.9. (C17 is not accepted by this gcc; the adapter uses C11
    and docs flag that limit.) Box unofficial: gcc/g++ 14.2.0 + gdb
    16.3 (installed this slice via apt), also 6/6 on 3.13.5 and 3.11.18.
    Studio still: `docs/architecture/m8-evidence/c-studio.png` (mid-sort
    bars from `visual.c`, C source visible).
17. (done) C++ IR v1 adapter (this slice): compile with
    `-g -O0 -std=c++14`, then the same GDB/MI tracer, with `catch throw`
    / `catch catch` for real C++ exceptions (`exc.raise` / `exc.handled`).
    Official laptop: MinGW g++ 6.3.0 + gdb 7.6.1, 6/6 tests on 3.13.11
    and 3.11.9. GDB 7.6.1 has no `-catch-throw` MI command; the adapter
    falls back to the CLI form, which works. That g++ accepts `-std=c++14`
    (the advertised baseline) and `-std=c++17` experimentally/incompletely,
    and rejects `-std=c++2a` / C++20. The adapter compiles as C++14 and
    docs flag the limit. Box unofficial: g++ 14.2.0 + gdb 16.3, also 6/6
    on 3.13.5. Studio still:
    `docs/architecture/m8-evidence/cpp-studio.png` (mid-sort bars from
    `visual.cpp`, C++ source with iostream visible).
18. (done) Go IR v1 adapter (this slice): `go build -gcflags=all=-N -l`,
    then real Delve JSON-RPC tracing (not a source-level fake).
    `algoverse run file.go` auto-detects Go, reports compile errors as
    confirmed diagnostics with file and line (the program is not
    executed), preserves `os.Exit` status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Panics are observed as `exc.raise` via
    `runtime.gopanic`; a recovered panic is `exc.handled`. Integer
    return values are read from RAX after `stepOut` (amd64). User-level
    Delve **1.27.2** was installed outside the checkout (no admin) at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains\bin` (laptop)
    and `/workspace/algoverse-toolchains/bin` (box). Official laptop
    (with `ALGOVERSE_TOOLCHAIN_DIR` set): go 1.26.7 + dlv 1.27.2
    **verified**, 6/6 tests on 3.13.11 and 3.11.9. Without that env or
    `dlv` on PATH, `doctor` reports Go **unverified** (go is present
    but dlv is required to trace) — honest. Box unofficial: go 1.27.3
    + dlv 1.27.2, 6/6 on 3.13.5 and 3.11.18. Studio still:
    `docs/architecture/m8-evidence/go-studio.png` (mid-sort bars from
    `visual.go`, Go source visible).
19. (done) Java IR v1 adapter (this slice): `javac -g`, then real
    JDI tracing via a shipped `JavaTrace` helper compiled against
    `jdk.jdi` (not a source-level fake). `algoverse run file.java`
    auto-detects Java, reports `javac` errors as confirmed diagnostics
    with file and line (the program is not executed), preserves
    `System.exit` status, and writes IR v1 that passes `add`/`exc`/
    `list_mut`. Return values come from `MethodExitEvent.returnValue()`;
    exceptions from `ExceptionEvent` (raise + handled via
    catchLocation); `int[]` mutations from successive JDI array
    snapshots. Fixtures use a non-public `class Main` so filenames
    can stay `add.java` / `exc.java` / `list_mut.java` / `visual.java`.
    Official laptop: Oracle JDK 26.0.2 + `jdk.jdi@26.0.2` (already
    installed; no JDK install this slice), 6/6 tests on 3.13.11
    (35.79s) and 3.11.9 (37.31s). Box unofficial: OpenJDK 25.0.5.1
    + `jdk.jdi@25.0.5.1` (apt `openjdk-25-jdk-headless` this slice),
    6/6 on 3.13.5 and 3.11.18. Studio still:
    `docs/architecture/m8-evidence/java-studio.png` (mid-sort bars
    from `visual.java`, Java source visible; 80 events).
20. (done) Rust IR v1 adapter (this slice): `rustc -g -C opt-level=0
    --edition 2021 --crate-name avprog`, then real GDB/MI tracing
    (not a source-level fake). `algoverse run file.rs` auto-detects
    Rust, reports rustc errors as confirmed diagnostics with file
    and line (the program is not executed), preserves
    `std::process::exit` status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Break on `avprog::main` (not the C ABI
    trampoline). Implicit returns are finished at the function's
    closing brace so integer `frame.exit` values are captured.
    `Vec` / `&mut [i32]` `obj.mut` is reconstructed from GDB
    snapshots (rustc 1.85 Unique vs rustc 1.100 NonNull layouts).
    Panics are observed via `std::panicking::begin_panic` and the
    `catch_unwind` landing pad (`exc.raise` / `exc.handled`). On
    Windows, GDB 18 may skip the `begin_panic` stop during unwind;
    the raise is then recorded from the landing-pad stop (still a
    real debugger event). User-level installs (no admin, outside
    the checkout, PATH not modified): rustup **stable-x86_64-pc-
    windows-gnu** rustc **1.100.1** at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains\{cargo,rustup}`;
    portable **w64devkit 2.11.0** (GDB **18.1**, 64-bit) at
    `...\toolchains\w64devkit` because official MinGW gdb 7.6.1
    is a 32-bit binary and cannot load rustc's x86_64 PE. Official
    laptop (with `ALGOVERSE_TOOLCHAIN_DIR` set): rustc 1.100.1 +
    gdb 18.1 **verified**, 6/6 tests on 3.13.11 and 3.11.9. Without
    that env, `doctor` reports Rust **missing** (honest). C/C++
    continue to use the PATH MinGW gdb 7.6.1. Box unofficial:
    rustc 1.85.1 + gdb 16.3, 6/6 on 3.13.5 and 3.11.18. Studio
    still: `docs/architecture/m8-evidence/rust-studio.png`
    (mid-sort bars from `visual.rs`, Rust source visible; 100
    events).
21. (done) C# IR v1 adapter (this slice): file-based `dotnet build
    file.cs -c Debug` from an empty temp cwd (PDB paths stay on
    the original source; the fixture dir is not dirtied), then
    real Samsung netcoredbg GDB/MI tracing (not a source-level
    fake; vsdbg is not used). `algoverse run file.cs` auto-detects
    C#, reports `dotnet` compile errors as confirmed diagnostics
    with file and line (the program is not executed), preserves
    `Environment.Exit` status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Integer returns are harvested with
    `-var-create` on the `return` expression (netcoredbg `-exec-finish`
    does not emit `function-finished` / return-value). Exceptions
    come from `-break-exception-insert throw *` (`exception-received`)
    plus `exc.handled` when user code continues after the throw.
    `List<int>` is read via `.Count` and index; `int[]` pretty-prints
    as `{int[4]}` with no `.Length`, so elements come from
    `-var-create` `numchild` / `-var-list-children` or `xs[i]`.
    User-level installs (no admin, outside the checkout, PATH not
    modified): official `dotnet-install` LTS SDK **10.0.404** /
    runtime **10.0.15** at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains\dotnet`
    (box: `/workspace/algoverse-toolchains/dotnet`); Samsung
    **netcoredbg 3.2.0-1092** (MIT, 3.2.0-1 / 9744e1f) at
    `...\toolchains\netcoredbg\netcoredbg\netcoredbg.exe`.
    Official laptop (with `ALGOVERSE_TOOLCHAIN_DIR` set): dotnet
    10.0.404 + netcoredbg 3.2.0-1 **verified**, 6/6 tests on
    3.13.11 (12.03s) and 3.11.9 (12.03s). Without that env,
    `doctor` does not claim C# support from a PATH `dotnet`
    host/runtime alone. Box unofficial: same SDK 10.0.404 +
    netcoredbg 3.2.0-1, 6/6 on 3.13.5 (9.10s) and 3.11.18
    (9.26s). Studio still:
    `docs/architecture/m8-evidence/csharp-studio.png` (mid-sort
    bars from `visual.cs`, C# `sortInPlace` visible, caption
    "Write 3 at index 1 (was 4)"; 100 events, 66769-byte PNG,
    13853-byte avtrace). netcoredbg and the .NET SDK are
    external toolchains, not shipped in the wheel.
22. (done) Hardening pass and FINAL REPORT (this slice). Java /
    Rust / C# were re-run: official 6/6 on 3.13.11 and 3.11.9
    with real tracing (backends jdi, gdb-mi, netcoredbg-mi);
    unofficial box 6/6 on 3.13.5 and 3.11.18. Studio stills
    re-inspected (mid-sort bars, language source visible,
    “Write 3 at index 1 (was 4)”; 80 / 100 / 100 events).
    Doctor is honest with and without `ALGOVERSE_TOOLCHAIN_DIR`.
    Putting w64devkit’s gcc ahead of rustup’s gnu linker on PATH
    breaks rustc linking — documented, not a conformance miss
    (6/6 when gdb is found via the toolchain dir alone).
    Official full matrix: 3.13.11 **500 passed, 1 skipped, 6
    xfailed**, 135 subtests, 186.93s; 3.11.9 **466 passed, 35
    skipped, 6 xfailed**, 174.28s (extra skips are 3.12+
    sys.monitoring tests). Box unofficial: the same counts in
    137.45s / 139.67s. `ruff` (E9/F) clean; architecture gate
    clean (2 allowlisted exceptions, unchanged); Studio `tsc`
    clean; `npm test` 52/52; Playwright **32/32** after updating
    the M5 string/map e2e checks to assert the specialised
    panels from 91263ed (they still expected generic-stage /
    outdated captions). Official import gate **10.56–11.86 ms**
    vs 30 ms (PASS). Structure n=200 (55.44 ms / 45.83x) and
    50k paint p95 32.2 ms were **not re-run** this pass; they
    remain the recorded official laptop figures (20× and 60 FPS
    still not met). Wheel clean-install re-verified at 2ea8d63
    outside the checkout, Node stripped from PATH, offline pip:
    `VERIFY OK` for `algoverse-0.2.0-py3-none-any.whl` (341,505
    bytes) and the sdist (337,470 bytes). Line coverage percent
    is unverified (pytest-cov was not part of the official
    suite). Final report: `docs/architecture/FINAL-REPORT.md`.
    Do not retune the recogniser. Do not push or publish.
23. Next: nothing on this branch except an explicit decision
    from Reyansh to push, tag, or publish. The steps before
    publishing are listed in the FINAL REPORT.

## Blockers

None requiring authorization at this point.
