# Browser Benchmarks

**English** · [简体中文](README.zh-CN.md)

Production browser benchmark suite measuring real `MarkdownEditor` Live Preview, CodeMirror 6, and Rust/Wasm Web Worker performance in headless Chromium. Each sample creates a fresh editor and Worker instance with offline synthetic payloads.

## Running Benchmarks

From the repository root:

```sh
# Full default suite (~1 MiB mixed Markdown, 1 warmup + 5 measured samples)
pnpm run benchmark

# Custom payload size, scenario, and output path (skipping rebuild)
pnpm run benchmark --no-build --scenario cursor-insert --bytes 4194304 --samples 3 --output dist/benchmark-reports/cursor-4m.json

# Quick smoke run
pnpm run benchmark --no-build --bytes 65536 --samples 1 --output dist/benchmark-reports/smoke.json
```

Set `CHROME_BIN` to point to a specific Chrome/Chromium executable. Reports are written to `dist/benchmark-reports/browser.json` by default and include raw samples, median, nearest-rank P95 and maximum timings, browser metadata, and the Wasm binary hash.

Run the optional 1 MiB replace-all stress cases with `--scenario replace-all-fences`, `replace-all-text`, or `replace-all-dense`. The dense case replaces every character on one physical line. They measure synchronous command time, first visible result, time until confirmed text can be saved, and time from the command until the browser file stream closes. Each checks the Rust snapshot, file readback, undo and redo.

## Static table layout

`pnpm run benchmark --scenario static-tables --samples 10` uses a fixed 83,600-byte fixture of 200 two-column tables regardless of `--bytes`. Timing starts after real Worker projection and DOM mounting. Geometry is read after each layout. The final check requires full-width tables and wider body columns. Parsing, PDF generation, downloads and app startup are outside the measurement.

On 2026-12-12, an Apple M3 running Chrome 158 at 1100 × 850 ran one warmup and ten samples per build. The baseline used the same harness on `bef483c`. The new renderer batches reads before writes and shares a text measurement canvas per document. At this sample size nearest-rank P95 is the maximum. [Raw samples](static-tables-2026-12-12.json)

| Phase | Median (ms) | P95 (ms) |
| --- | ---: | ---: |
| Initial layout | 45.05 → 20.65 | 67.1 → 32.0 |
| Same width | 4.4 → 1.5 | 6.8 → 1.7 |
| Resize to 66% | 41.7 → 11.5 | 62.7 → 15.1 |

A second ten-sample run returned medians of 19.40, 1.40 and 11.25 ms respectively.

## Scenarios

| Scenario | What It Measures |
| --- | --- |
| **Paste a paragraph** | Pastes short text into an existing paragraph and verifies the visible edit and confirmed document. |
| **Find next** | Sets a query at the top and reveals its unique match at the end, checking the exact selection. |
| **Undo and redo** | Separately times each command after an inline edit and checks the visible text, document and revision. Setup edits are outside the measurement. |
| **Open** | Creates the editor with the initial ~1 MiB document and measures from editor creation. |
| **Single character insert** | Types one character into an already-open, fully parsed ~1 MiB document. |
| **Replace a character** | Selects and replaces one character near the start of a parsed document. |
| **Scroll** | Dispatches real mouse wheel events on an open document and verifies viewport scroll and newly mounted content. |
| **Bulk insert** | Sends a single trusted `Input.insertText` payload into an empty editor. |
| **Paste** | Dispatches a synthetic `ClipboardEvent` containing the full payload through CodeMirror's paste pipeline (excluding OS clipboard overhead). |
| **Prepend (cursor insert)** | Prepends a second ~1 MiB payload at the start of an already-parsed ~1 MiB document and simulates an immediate `input.settled()` + `confirmedValue` save round-trip. |
| **Drag & drop** | Dispatches a browser drag-and-drop sequence via CDP with the full payload. |

## Document lifecycle

Run one scenario with `pnpm run benchmark --scenario first-edit --samples 5`. Use `switch-document` for switching from an open document to a new editor and Worker, and `switch-back` for returning to an editor instance retained by the host. These scenarios measure component lifecycle inside a loaded benchmark page. The first two create a fresh Worker and can reuse browser asset caches. The retained case prepares both views before starting the timer.

Each sample measures `visibleMs` (document visible), `openReadyMs` (Worker open acknowledged), `firstInputMs` (local input accepted), `inputVisibleMs` (edited text visible), `saveReadyMs` (exact edit confirmed), and `savedMs` (browser file write complete). `firstAttemptMs` is the time the visible view is focused and the runner is ready to send its first keystroke. A discarded attempt is recorded as `firstAttemptDropped: 1` and retried after open so the report still contains save timings. The test compares the file readback with the Worker snapshot and checks the caret position.

On 2026-12-12 the same M3 and Chrome 158 ran [first-edit on roughly 1 MiB](first-edit-2026-12-12.json). All five measured samples accepted the first input after one warmup. Median / P95 were 50.1 / 59.0 ms for visible input and 111.8 / 157.0 ms for save readiness. This component baseline excludes desktop startup.

## Metrics & Validation

- `visibleMs` (**Time to Visible Frame**): Elapsed time until target content renders across two consecutive animation frames (measured from the first observed frame).
- `confirmedMs` (**Time to Confirmed Text**): Elapsed time until the Rust/Wasm Worker commits the revision and `editor.confirmedValue` is ready to persist.
- `parsedMs` (**Full-Document Parse Complete**): Elapsed time until background incremental syntax analysis completes for the entire document.
- `afterConfirmMs`: Delta between `confirmedMs` and `parsedMs` (`0` when both resolve together).
- `searchCommandMs`: Synchronous query setup and Find Next command. `afterSearchCommandMs`: Time from command completion to the first visible match, including viewport projection and painting.

Every sample checks the visible viewport and compares the editor text and `confirmedValue` with the expected result. The prepend scenario also checks a Rust snapshot and reads back the saved file. See [Benchmark Results](../README.md#browser-benchmarks).

## Operation trace memory

After `pnpm build:editor`, run `node --expose-gc benchmarks/observer-memory.mjs`. Each observer receives twenty distinct 1 MiB ASCII inserts. The script checks the input counts and retained edit lengths for both detail levels. Heap changes after GC are estimates for the observer alone and exclude document storage, the undo stack and the UI.
