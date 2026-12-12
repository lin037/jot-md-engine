# Interactive Demo (`apps/demo`)

**English** · [简体中文](README.zh-CN.md)

Reference web application mounting `MarkdownEditor` in Live Preview and Split modes alongside the built-in outline, toolbar, heading folding, KaTeX math, Mermaid diagrams, shortcut customization, runtime language switching, and telemetry panel.

> **Live hosted demo**: [lin037.github.io/jot-md-engine](https://lin037.github.io/jot-md-engine/)

## Try the editor and export a PDF

Start editing immediately. Use the toolbar to switch views and language. Choose **Load sample** to replace the document or **Insert at cursor** to keep your edits. Documents stay in page memory. The header opens the outline, styles, performance and export panels.

1. Load **Travel notes**, drag a header divider, then open **Export**.
2. The layout draft inherits the editor’s column proportions. Each adjustable table has its own bar in a scrollable list. Click a table title to locate it in the draft. The list loads up to eight bars per page and retains widths across pages. Drag a divider on the segmented bar or draft header. Arrow keys move a divider in small steps, and Shift increases the step. The pair’s total width stays fixed. **Reset table** restores the editor layout. Editing the source or closing the export panel clears overrides.
3. Choose A3, A4, A5, B4, B5, Letter or Legal and one to four columns. **Preview PDF** shows the actual pages. Enter a page number to jump. **Download PDF** saves the same file. Close the viewer to adjust the draft again.
4. **Browser print** prints the HTML draft using the browser’s own line and page breaks.

Large drafts start with an excerpt. **Load full document** exposes later tables. Previewing the PDF or using **Browser print** automatically lays out the entire document.

The style panel offers JetBrains Mono, Lora and locally installed Maple Mono. **Import font** selects a TTF or OTF for editing and export in this tab until reload. To embed a system font such as Maple, import its file and ensure you have permission to embed it.

The first PDF preview loads the typesetter, selected font and reader on demand. Generation runs locally. Browser print remains available if network restrictions or cross-origin images prevent generation. See [the export lab](../export-lab/README.md) for details.

## Inspect editing performance

The Demo starts with 15 px body text. Adjust editor type in **Styles** and print size separately in **Export**.

**Performance** plots the last 32 edit confirmations in order, one sample per revision. P50 shows typical latency, P95 the slower end and P100 the maximum. Bars scale to the current maximum. Hover to see milliseconds. Loading a sample replaces the document and counts as an edit.

Edit sync includes the request round trip. Viewport nodes come from the latest Live Preview layout and changed blocks come from syntax updates. Missing values appear as “—”. Periodic refresh stops when the panel or tab is hidden. The editing chart retains only durations.

After previewing an export, reopen Performance for separate breakdowns of the latest successful draft and PDF. The PDF timer runs from the click through painting page one, including any wait for the full draft, startup, artwork, fonts and engine setup, typesetting and first-page rendering. Cancellation and page navigation leave the last result in place.

## Running Locally

After installing workspace prerequisites (see [Building from Source](../../README.md#building-from-source)), run from the repository root:

```sh
pnpm run demo:dev
```

Then open `http://127.0.0.1:4173/`.

## Commands

| Command | Description |
| --- | --- |
| `pnpm run demo:dev` | Build protocol/Wasm bindings and start the Vite dev server on `127.0.0.1:4173` |
| `pnpm run demo:build` | Produce a static bundle in `dist/demo/` (with relative `./` asset paths) |
| `pnpm run test:browser demo` | Run automated Chromium checks against the Demo (modes, Mermaid, 1 MiB mixed doc) |

For embedding `@jot-md/editor` in your own application, see the [Package Guide](../../packages/editor/README.md).
