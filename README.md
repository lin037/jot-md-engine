<p align="center">
  <img src="docs/assets/jot.svg" alt="Jot Markdown Engine" width="72" height="72">
</p>
<h1 align="center">Jot Markdown Engine</h1>
<p align="center">
  A framework-neutral, Rust/WebAssembly-powered Markdown editor for the web.<br>
  Instant typing on the main thread, incremental parsing in a Web Worker, and virtualized rendering for large documents.
</p>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>
<p align="center">
  <a href="https://lin037.github.io/jot-md-engine/"><strong>Live Demo</strong></a> ·
  <a href="packages/editor/README.md">Package Guide</a> ·
  <a href="docs/README.md">Documentation</a>
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@jot-md/editor"><img src="https://img.shields.io/npm/v/@jot-md/editor?color=086c60" alt="npm version"></a>
  <a href="https://github.com/lin037/jot-md-engine/actions/workflows/ci.yml"><img src="https://github.com/lin037/jot-md-engine/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-426c5a" alt="MIT License"></a>
  <a href="https://codemirror.net/"><img src="https://img.shields.io/badge/CodeMirror-6-1F5F9B?logo=codemirror&amp;logoColor=white" alt="CodeMirror 6"></a>
  <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-B5411A?logo=rust&amp;logoColor=white" alt="Rust"></a>
  <a href="https://wasm-bindgen.github.io/wasm-bindgen/"><img src="https://img.shields.io/badge/WebAssembly-654FF0?logo=webassembly&amp;logoColor=white" alt="WebAssembly"></a>
</p>

## Features

- **Five Editor Modes**: Switch seamlessly between `live-preview` (in-place rich editing), `split` (side-by-side source and preview, default), `source`, read-only `preview`, and `pretext` (layout diagnostics).
- **Rich Markdown & Interactive Tables**: Supports CommonMark/GFM tables (with in-place cell editing, row/column commands, and resizable columns), clickable task checkboxes, strikethrough, KaTeX math (`@jot-md/editor/math/lazy`), Mermaid diagrams (`@jot-md/editor/mermaid`), and optional inline `<br>` / `<img>` tags.
- **Built for Large Documents**: CodeMirror 6 keeps typing, IME composition, selection, and undo/redo responsive on the main thread, while a Rust/Wasm Web Worker parses incrementally and sends only viewport-scoped DOM projections.
- **Modular Workbench Tools**: Optional plugins for a customizable toolbar (`@jot-md/editor/toolbar`), virtualized heading outline (`@jot-md/editor/outline`), section folding (`@jot-md/editor/heading-fold`), command palette (`Ctrl+Shift+P`), and shortcut editor.
- **Framework-Neutral & Localizable**: Mounts into any DOM element (works with vanilla TS/JS, React, Vue, Electron, or Tauri). Built-in `en` and `zh-CN` UI with `translations` support for custom languages.

## Quick Start

### 1. Install

```sh
npm install @jot-md/editor
```

### 2. Create a Web Worker (`src/editor.worker.ts`)

`@jot-md/editor` runs its Rust/Wasm parser in a dedicated Web Worker. Your bundler must support ES module Workers and `.wasm` assets (in Vite, set `worker: { format: "es" }`).

```ts
import { bootstrapEditorWorker } from "@jot-md/editor/worker";

void bootstrapEditorWorker({
  endpoint: self,
  loadWasm: () => import("@jot-md/editor/wasm"),
});
```

### 3. Mount the Editor

Give the host container an explicit height (the editor manages its own virtualized scroll viewport) and clean up both `editor` and `worker` on unmount:

```ts
import { MarkdownEditor, type MarkdownEditorOptions } from "@jot-md/editor";

type DocumentId = MarkdownEditorOptions["session"]["documentId"];

const worker = new Worker(new URL("./editor.worker.ts", import.meta.url), {
  type: "module",
});

const editor = new MarkdownEditor({
  root: document.querySelector<HTMLElement>("#editor")!, // e.g. style="height: 80vh"
  mode: "live-preview",
  session: {
    endpoint: worker,
    documentId: "note" as DocumentId,
    generation: 1,
    source: "# My Note\n\nStart writing here.\n",
    syntaxProfile: {
      id: "default",
      version: 1,
      // Enable standard CommonMark fenced code tags like ```ts
      enabledExtensions: [{ id: "commonmark-fence-language", version: "1.0.0" }],
    },
  },
  onError: console.error,
});

await editor.open();

// Safe persistence: wait for the Worker to confirm pending edits
await editor.input.settled();
const markdown = editor.confirmedValue;
```

> **Note on Markdown syntax**: By default, backtick code fences expect a space before the language name (` ``` ts `). Include `commonmark-fence-language` in `enabledExtensions` (as shown above) if your documents use standard ` ```ts ` fences. See [Markdown Dialect](docs/guides/markdown.md) for details.

See the **[Package Guide](packages/editor/README.md#quick-start-vite--typescript)** for complete setup (KaTeX, Mermaid, Toolbar, Outline, React/SPA lifecycle, theming, and troubleshooting).

## Real-World Example

[Jotiva](https://github.com/lin037/jotiva), a desktop Markdown editor, embeds `@jot-md/editor` in production. See its [editor setup](https://github.com/lin037/jotiva/blob/main/src/editor/note-editor.ts).

[![Jotiva on macOS showing editor themes and a window note](docs/assets/jotiva-macos-themes.webp)](https://github.com/lin037/jotiva)

## How It Works

Jot keeps typing lag-free on megabyte-scale files by separating three responsibilities:

```mermaid
flowchart LR
    subgraph Main["Browser Main Thread"]
        Input["CodeMirror 6<br/>Input, IME, Selection & Undo"]
        Session["TypeScript Adapter<br/>Serial Transactions & Projection Cache"]
        View["Live Preview / Preview<br/>Viewport-Mounted DOM"]
        Layout["Virtual Layout<br/>Off-Screen Estimation & Scroll Compensation"]

        Input -->|Edits| Session
        Session <-->|Viewport Slices & Patches| View
        Layout <-->|Estimated & Measured Heights| View
    end

    subgraph Worker["Web Worker"]
        Engine["Rust / WebAssembly<br/>Rope Buffer, Incremental Parser & Projections"]
    end

    Session <-->|Versioned Protocol v1| Engine
```

1. **Instant local feedback**: Keystrokes, IME composition, and undo/redo happen synchronously in CodeMirror 6 without waiting for the parser.
2. **Revision-safe Worker parsing**: Edits are batched serially to the Rust/Wasm Worker with a `baseRevision`. Stale analysis or projection responses from older revisions are discarded automatically.
3. **Viewport-only DOM**: Instead of mounting an entire large document, the editor requests render slices only for the visible viewport and estimates off-screen heights to keep scrolling smooth.

Read more in [Editing Pipeline](docs/architecture/editing-pipeline.md), [Wire Protocol](docs/architecture/protocol.md), and [Virtual Layout](docs/architecture/virtual-layout.md).

## Browser Benchmarks

Measured on November 29, 2026 (UTC+8), in headless Chrome with a production build and a **1 MiB Markdown document**.

| Operation | Time to Visible Frame | Time to Confirmed Text | Full-Document Parse Complete |
| --- | ---: | ---: | ---: |
| Open document | 17.6 / 29.9 ms | 71.4 / 112.7 ms | 241.2 / 323.2 ms |
| Single character insert | 12.6 / 14.2 ms | 18.2 / 24.4 ms | 18.2 / 24.4 ms |
| Scroll to new region | 23.1 / 24.7 ms | — | — |
| Paste short text into a paragraph | 12.8 / 14.0 ms | 15.6 / 21.0 ms | 15.6 / 21.0 ms |
| Find a match near the end | 83.2 / 146.1 ms | — | — |
| Undo an inline edit | 15.6 / 17.9 ms | 8.8 / 22.5 ms | 8.8 / 22.5 ms |
| Redo an inline edit | 15.9 / 21.4 ms | 8.1 / 22.3 ms | 8.1 / 22.3 ms |
| Insert full 1 MiB payload | 22.3 / 24.3 ms | 68.8 / 110.4 ms | 202.9 / 361.2 ms |
| Paste full 1 MiB payload | 31.7 / 32.8 ms | 67.2 / 109.2 ms | 193.5 / 334.5 ms |
| Prepend 1 MiB into existing 1 MiB doc | 20.0 / 27.4 ms | 110.6 / 139.7 ms | 283.5 / 361.8 ms |

*Values are `median / max` in milliseconds across two rounds of 5 samples each (one warmup per round). See [Benchmarks](benchmarks/README.md) for methodology and how to run them locally.*

<details>
<summary>Environment & timing definitions</summary>

- **Hardware & browser**: Apple M3, macOS (Darwin 25.1.0), Chrome 158.0.8127.37 headless, 1100 × 850 viewport, 1,048,985-byte mixed Markdown payload.
- **Visible Frame**: Time until the updated content appears in two consecutive rendered frames.
- **Confirmed Text**: Time until the Rust/Wasm Worker commits the revision and the host can safely read `editor.confirmedValue` for persistence.
- **Full-Document Parse Complete**: Time until background incremental syntax analysis finishes for the entire document.

</details>

## Documentation

| Topic | Guide |
| --- | --- |
| Installation, API, plugins, i18n, and bundling | [Package Guide](packages/editor/README.md) |
| Modes, shortcuts, tables, outline, and saving | [Editor Guide](docs/guides/editor.md) |
| Supported Markdown syntax and extensions | [Markdown Dialect](docs/guides/markdown.md) |
| CSS variables, layout metrics, and theming | [Theming & Layout](docs/guides/theming.md) |
| Pipeline, protocol, and virtual layout | [Architecture Docs](docs/README.md) |
| Local setup, tests, and pull requests | [Contributing Guide](CONTRIBUTING.md) · [Development Guide](docs/contributing/development.md) |

## Building from Source

Contributors working inside this monorepo need **Node.js >= 22.13**, **pnpm 11.11.0**, and **rustup** (which installs the pinned toolchain from `rust-toolchain.toml` and the `wasm32-unknown-unknown` target):

```sh
git clone https://github.com/lin037/jot-md-engine.git
cd jot-md-engine
cargo install wasm-bindgen-cli --version 0.2.126 --locked
pnpm install --frozen-lockfile
pnpm run demo:dev
```

Open `http://127.0.0.1:4173/` to run the interactive demo locally.

To build and verify the publishable npm package locally:

```sh
pnpm run build:editor
pnpm run package:verify
```

## Acknowledgments & License

Jot builds on [CodeMirror 6](https://codemirror.net/), [Lezer](https://lezer.codemirror.net/), [Rust](https://www.rust-lang.org/), [wasm-bindgen](https://wasm-bindgen.github.io/wasm-bindgen/), [KaTeX](https://katex.org/), [Mermaid](https://mermaid.js.org/), and [Tabler Icons](https://tabler.io/icons). Its off-screen text layout estimation draws inspiration from [Pretext](https://github.com/chenglou/pretext).

Licensed under the [MIT License](LICENSE). Bundled third-party fonts, stylesheets, and crate notices are listed in [THIRD-PARTY-NOTICES.txt](packages/editor/THIRD-PARTY-NOTICES.txt).
