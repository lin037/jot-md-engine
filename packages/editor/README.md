# @jot-md/editor

**English** · [简体中文](https://github.com/lin037/jot-md-engine/blob/main/docs/zh-CN/guides/package.md)

A framework-neutral, Rust/WebAssembly-powered Markdown editor component for the browser. CodeMirror 6 handles typing, IME composition, selections, and undo/redo on the main thread, while a Rust engine running inside a Web Worker parses Markdown incrementally and renders only the visible viewport.

## Contents

- [Installation](#installation)
- [Quick Start (Vite + TypeScript)](#quick-start-vite--typescript)
- [Using in React / SPAs](#using-in-react--spas)
- [Editor Modes, Read-Only & External Updates](#editor-modes-read-only--external-updates)
- [Optional Plugins & Rich Content](#optional-plugins--rich-content)
- [Commands, Shortcuts & Focus](#commands-shortcuts--focus)
- [Images & Links](#images--links)
- [Internationalization (i18n)](#internationalization-i18n)
- [Multi-Tab History](#multi-tab-history)
- [Styling & Layout](#styling--layout)
- [Table widths](#table-widths)
- [Static Document Rendering](#static-document-rendering)
- [Events & Subpath Exports](#events--subpath-exports)
- [Troubleshooting](#troubleshooting)

## Installation

```sh
npm install @jot-md/editor
```

> **Browser & bundler requirements**: Requires a modern browser with ES Module Web Workers and WebAssembly, and a bundler that resolves Worker URLs and `.wasm` imports (Vite works out of the box with `worker: { format: "es" }`).

## Quick Start (Vite + TypeScript)

### 1. Create a container with an explicit height

The editor manages its own virtualized scroll viewport, so its mount element must have a bounded height (inside Flex or Grid layouts, also add `min-height: 0`):

```html
<div id="editor" style="height: 80vh; min-height: 0;"></div>
<script type="module" src="/src/main.ts"></script>
```

### 2. Create the Web Worker entry

Create `src/editor.worker.ts` to host the bundled Rust/Wasm engine. In Vite, set `worker: { format: "es" }` in `vite.config.*`:

```ts
import { bootstrapEditorWorker } from "@jot-md/editor/worker";

void bootstrapEditorWorker({
  endpoint: self,
  loadWasm: () => import("@jot-md/editor/wasm"),
});
```

### 3. Mount `MarkdownEditor`

```ts
import { MarkdownEditor, type MarkdownEditorOptions } from "@jot-md/editor";

type DocumentId = MarkdownEditorOptions["session"]["documentId"];

const worker = new Worker(new URL("./editor.worker.ts", import.meta.url), {
  type: "module",
});

const editor = new MarkdownEditor({
  root: document.querySelector<HTMLElement>("#editor")!,
  mode: "live-preview",
  session: {
    endpoint: worker,
    documentId: "note" as DocumentId,
    generation: 1,
    source: "# My Note\n\nStart writing here.\n",
    syntaxProfile: {
      id: "default",
      version: 1,
      enabledExtensions: [
        { id: "commonmark-fence-language", version: "1.0.0" },
        { id: "html-inline", version: "1.0.0" },
      ],
    },
  },
  onError: console.error,
});

await editor.open();

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    editor.dispose();
    worker.terminate();
  }
});
```

**Understanding `session` options:**

- `endpoint`: Each `MarkdownEditor` instance expects its own dedicated `Worker`. When unmounting, always call `editor.dispose()` first, then `worker.terminate()`.
- `documentId` & `generation`: `documentId` identifies the logical document; `generation` distinguishes separate open lifecycles (`1` for a single lifecycle).
- `syntaxProfile.enabledExtensions`: Optional built-in dialect extensions:
  - `commonmark-fence-language` (`1.0.0`): Allows attached language tags on backtick fences like ```` ```ts ```` (without it, Jot expects a space: ```` ``` ts ````).
  - `html-inline` (`1.0.0`): Renders `<br>` line breaks and single-line `<img>` tags in preview views.
- Always `await editor.open()` before invoking editing commands or `setValue()`.

### Saving Safely

`editor.value` reflects the latest optimistic text in CodeMirror, while `editor.confirmedValue` holds the latest text committed by the Rust/Wasm Worker. Before persisting a document (once any active IME composition finishes), wait for pending input to settle:

```ts
await editor.input.settled();
const revision = editor.revision;
const markdown = editor.confirmedValue;
await saveDocument(revision, markdown);
```

- Use `editor.input.settled()` when you only need pending edits and IME text committed to the Worker.
- Use `await editor.settled()` when you also want pending mode switches and viewport renders to finish.

## Using in React / SPAs

Because `MarkdownEditor` mounts directly onto a DOM element and owns a dedicated Web Worker, create and dispose both inside a lifecycle hook (guarding against unmount before `open()` finishes):

```tsx
import { useEffect, useRef } from "react";
import { MarkdownEditor, type MarkdownEditorOptions } from "@jot-md/editor";

type DocumentId = MarkdownEditorOptions["session"]["documentId"];

export function NoteEditor({ id, initialSource }: { id: string; initialSource: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;

    let disposed = false;
    const worker = new Worker(new URL("./editor.worker.ts", import.meta.url), {
      type: "module",
    });

    const editor = new MarkdownEditor({
      root,
      mode: "live-preview",
      session: {
        endpoint: worker,
        documentId: id as DocumentId,
        generation: 1,
        source: initialSource,
        syntaxProfile: {
          id: "default",
          version: 1,
          enabledExtensions: [{ id: "commonmark-fence-language", version: "1.0.0" }],
        },
      },
      onError: console.error,
    });

    void editor.open().catch((error) => {
      if (!disposed) console.error(error);
    });

    return () => {
      disposed = true;
      editor.dispose();
      worker.terminate();
    };
  }, [id]);

  return <div ref={hostRef} style={{ height: "100%", minHeight: 0 }} />;
}
```

## Editor Modes, Read-Only & External Updates

| Mode | Description |
| --- | --- |
| `live-preview` | Inline rich editing in a single pane. The active block reveals raw syntax while tables remain editable in place. |
| `split` | Default mode. Side-by-side CodeMirror source on the left and a rendered surface on the right (controlled by `surfaceMode`). |
| `source` | CodeMirror Markdown source editor with syntax highlighting inside code and formula blocks. |
| `preview` | Read-only virtualized Markdown preview. |
| `pretext` | Diagnostic layout view rendering estimated block heights prior to DOM measurement. |

- For a text file, use `{ mode: "source", plainTextSource: true }`. CodeMirror skips Markdown highlighting, list continuation, fence completion and image paste conversion in source mode. Switching to Live Preview restores Markdown editing. Search, undo and the shared document session stay available. Explicit formatting commands still insert Markdown.
- **Switch modes**: `await editor.setMode("live-preview")` (or `await editor.setSurfaceMode("pretext")` in `split` mode).
- **Lock editing**:
  - `editor.setReadOnly(true)` (or `input: { readOnly: true }`) keeps the CodeMirror selection/search active while blocking edits; `editor.canEdit` reflects whether the editor is currently editable.
  - `mode: "preview"` mounts only the read-only virtualized preview pane without CodeMirror input.
- **Replace the document externally**: Call `editor.setValue(markdown)` after `open()`.

## Optional Plugins & Rich Content

### Math (KaTeX)

Use the lazy renderer (loads KaTeX on the first visible formula) or the eager renderer, and pass it to `surface.renderMath` (shared with `livePreview` unless `livePreview.renderMath` is specified separately):

```ts
import { MarkdownEditor } from "@jot-md/editor";
import { createLazyKaTeXRenderer } from "@jot-md/editor/math/lazy";
// Or eager: import { createKaTeXRenderer } from "@jot-md/editor/math";

const editor = new MarkdownEditor({
  root,
  session,
  surface: {
    renderMath: createLazyKaTeXRenderer(),
  },
});
```

Import `@jot-md/editor/math.css` alongside the default injected editor styles (it includes KaTeX CSS and font assets). If you set `installStyles: false`, import `@jot-md/editor/styles.css` to load both core and KaTeX styles together.

### Mermaid Diagrams

Install the optional peers to enable width-aware flowcharts. Mermaid loads when the first diagram renders.

```sh
pnpm add mermaid@^11.17.2 @mermaid-js/layout-elk@0.2.3 elkjs@^0.9.3
```

```ts
import { createMermaidPlugin } from "@jot-md/editor/mermaid";
import { adaptiveFlowcharts } from "@jot-md/editor/mermaid/elk";

const mermaidPlugin = createMermaidPlugin({
  ...adaptiveFlowcharts,
  theme: "neutral",       // or (element) => isDark ? "dark" : "default"
});
```

Diagrams fit the content width without horizontal scrolling. Linear flowcharts can wrap into rows or columns, and vertical branches can fold where a single edge connects two stages. Diagrams retain their natural font size when the layout fits. An explicit layout in the diagram takes precedence. To use Mermaid’s default layout, supply `load: () => import("mermaid")` instead of the preset.

You can also pass `themeVariables` (best paired with `theme: "base"`), `maxSourceLength` (default `50_000`), `cacheMaxEntries`, and `cacheMaxBytes`.

### Heading Folding

Add `createHeadingFoldPlugin()` to `plugins` to fold and unfold sections under headings (default shortcut: `Ctrl+Shift+O` on macOS, `Ctrl+Alt+F` elsewhere). Folding affects only display; the underlying Markdown source remains untouched.

### Toolbar

Add `createToolbarPlugin()` to `plugins` for a customizable formatting, table, image, search, and command-palette toolbar:

```ts
import { createToolbarPlugin } from "@jot-md/editor/toolbar";

const editor = new MarkdownEditor({
  root,
  session,
  plugins: [
    createToolbarPlugin({
      className: "my-toolbar",
      groups: [
        ["history.undo", "history.redo"],
        ["toolbar.open-heading", "format.bold", "toolbar.open-table"],
        ["search.open"],
      ],
    }),
  ],
});
```

Toggle plugins dynamically with `await editor.setPluginEnabled("toolbar", false)`. You can also supply `renderIcon(commandId, document)` or build your own external buttons using `editor.canEdit` and `editor.executeCommand(id, undefined, { preserveViewport: true })`.

### Document Outline

Mount an interactive, virtualized heading outline into any container (sidebar, drawer, etc.):

```ts
import { mountOutline } from "@jot-md/editor/outline";

const outline = mountOutline(document.querySelector<HTMLElement>("#outline")!, editor, {
  rowHeight: 32,
  scrollbar: "direct", // or "native"
});

// Clean up when removing the panel:
outline.dispose();
```

Or manage its lifecycle through `createOutlinePlugin({ container, enabled: false })` and toggle it via `editor.setPluginEnabled("outline", true)`.

## Commands, Shortcuts & Focus

All formatting, block structure, table, search, and view operations go through `editor.commands`:

- **Command palette & shortcut UI**: Call `editor.openCommandPalette()`, or mount the built-in shortcut editor with `mountShortcutSettings(container, editor.commands, editor.i18n)` from `@jot-md/editor/component`.
- **Programmatic execution**: Check applicability with `editor.canExecuteCommand(id, anchor?)` and execute with `editor.executeCommand(id, anchor?, options?)`.
- **Custom keybindings**: Update bindings via `editor.commands.configureShortcuts({ "format.bold": "Mod-Shift-b", "format.italic": null })` (`Mod` resolves to `Command` on macOS and `Ctrl` elsewhere).
- **Focus navigation**: Bind `"focus.editor"`, `"focus.outline"`, and `"focus.toolbar"`, or register your own panels via `editor.registerFocusTarget("focus.properties", panelElement)`.

<details>
<summary>Built-in command IDs</summary>

| Category | Command IDs |
| --- | --- |
| Inline formatting | `format.bold`, `format.italic`, `format.code`, `format.strikethrough`, `format.math`, `format.link` |
| Blocks & lists | `format.paragraph`, `format.heading-1`..`format.heading-6`, `format.bullet-list`, `format.ordered-list`, `format.task-list`, `format.quote`, `task.toggle-checked`, `list.renumber` |
| Insertions | `insert.image`, `insert.code-block`, `insert.math-block`, `insert.table`, `insert.thematic-break` |
| Table | `table.next-cell`, `table.previous-cell`, `table.cell-above`, `table.cell-below`, `table.clear-cell`, `table.insert-row-below`, `table.delete-row`, `table.insert-column-after`, `table.delete-column` |
| Search & replace | `search.open`, `search.replace`, `search.next`, `search.previous`, `search.replace-next`, `search.replace-all` |
| Editing & navigation | `history.undo`, `history.redo`, `document.goto-line`, `selection.next-occurrence`, `editor.exit-block`, `editor.insert-before` |
| Focus & view | `focus.editor`, `focus.outline`, `focus.toolbar`, `mode.source`, `mode.live-preview`, `mode.preview` |
| Panels & pickers | `command.palette`, `shortcut.settings`, `toolbar.open-heading`, `toolbar.open-table`, `toolbar.open-image`, `toolbar.open-more` |

</details>

## Images & Links

### Images

Provide `saveImage` to persist pasted or picked image files (for example, uploading to object storage or writing to disk) and `resolveImageSrc` to map Markdown destinations to browser-loadable URLs:

```ts
const editor = new MarkdownEditor({
  root,
  session,
  async saveImage(file, { signal }) {
    const { destination } = await uploadImage(file, { signal });
    return { destination, alt: file.name };
  },
  resolveImageSrc(destination) {
    const url = new URL(destination, noteAssetsBaseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  },
});

await editor.open();
editor.insertImage({ destination: "./images/diagram.png", alt: "Architecture" });
```

Multiple pasted or picked images are inserted inline in order, separated by spaces, preserving list, quote, and table cell structure with a single undo step. If any upload fails or is aborted, none of the images in that batch are inserted.

### Intercepting Link Clicks

Pass `surface: { onLink(url, event) { ... } }` (also shared with `livePreview` unless `livePreview.onLink` is provided) to handle clicks on external links or internal note links:

```ts
surface: {
  onLink(url, event) {
    event.preventDefault();
    window.open(url, "_blank", "noopener,noreferrer");
  },
}
```

## Internationalization (i18n)

`locale` defaults to `"auto"` (matching `navigator.languages` against built-in `en` and `zh-CN`, falling back to `en`). Switch languages at runtime with `editor.setLocale("zh-CN")`, or supply custom dictionaries via `translations`:

```ts
const editor = new MarkdownEditor({
  root,
  session,
  locale: "fr",
  translations: {
    fr: {
      Bold: "Gras",
      "Insert image": "Insérer une image",
    },
  },
});
```

Dictionary keys are the English source strings (see [phrases.ts](src/core/phrases.ts)), with `$1`, `$2`, ... for positional placeholders.

## Multi-Tab History

To release editor instances and Workers for background tabs while preserving undo/redo:

1. Wait for `await editor.input.settled()` and save `editor.confirmedValue`.
2. Call `const history = editor.captureHistory()` (returns `undefined` if there is no history) and store it per tab in memory, then call `editor.dispose()` and `worker.terminate()`.
3. When reopening the tab, pass `history` in `MarkdownEditorOptions`. History is restored automatically when both `documentId` and initial `source` match.

## Styling & Layout

Styles are injected automatically by default. To bundle CSS yourself, import `@jot-md/editor/styles.css` (or `@jot-md/editor/core.css` without KaTeX) and pass `installStyles: false`.

Update colors and layout metrics via `theme` options or at runtime:

```ts
await editor.setTheme({
  colors: {
    background: "#ffffff",
    text: "#24292f",
    link: "var(--brand-link)",
  },
  layout: {
    fontFamily: "system-ui, sans-serif",
    fontSize: 16,
    codeBlockWrap: "wrap",
    metrics: { paragraphLineHeight: 26 },
  },
});
```

Set `--jot-motion-control`, `--jot-motion-popup` and `--jot-motion-easing` on the mount element to tune [toolbar motion](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/theming.md#motion). Use `0ms` to disable a duration. The editor respects reduced motion.

Syntax highlighting is built in and uses the code fence's language label. Set CSS variables such as `--jot-syntax-keyword` on the editor mount element to customize the shared palette. See [syntax highlighting colors](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/theming.md#syntax-highlighting-colors).

Always use `theme.layout` or `editor.setLayoutStyle()` for font size, line height, and padding so that off-screen height estimation stays aligned with rendered DOM lines. After loading custom web fonts, call `await editor.invalidateLayout()`. See [Theming & Layout](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/theming.md) for all CSS variables and selectors.

## Table widths

Set `surface.table.mode` to `"adaptive"` for content-aware sizing and paired divider dragging. Use `resolveTableKey` with `widthStorage` to persist manual overrides in a host-selected store. The public types `TableLayoutOptions`, `TableWidthPreference` and `TableWidthStorage` are exported from `@jot-md/editor/table`. See the [localStorage example](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/editor.md#tables).

## Static Document Rendering

Use `StaticDocumentRenderer` from `@jot-md/editor/render` to render a document without mounting an interactive editor. Pass fully expanded projection nodes (no deferred children), and use the normalized source from the **same confirmed revision**. `mount(node)` returns an element; append the elements to `root` in document order. Connect `root` to the document at the intended width and apply the host's styles before calling `prepare(signal)`.

To carry manual widths into a static preview, supply the same document-scoped key strategy and preloaded values used by `surface.table`. Resolve keys against the snapshot being printed. Worker-local node IDs can differ between projections.

```ts
const renderer = new StaticDocumentRenderer({
  root, source,
  table: { resolveTableKey, widthStorage: { load: key => preferences.get(key) } },
});
```

The renderer reads each preference at mount and never writes it. A positive `basis` scales manual widths to the page. Automatic columns absorb the remaining space first. Unresolvable keys, unavailable storage, invalid overrides and changed column counts use automatic sizing. Call `layout()` after changing paper width. Mount a new snapshot to pick up new preferences. Static adapters can return a write callback from their `onLayout` measurement so every table is measured before any column styles change.

- `prepare(signal)` measures layout, waits for registered code highlighting, static code-block plugins, and the document's current `fonts.ready`, then measures again. It is best-effort: if a plugin fails, its source stays readable and the block has `data-jot-static-fallback`.
- `prepare` does not wait for image load/decode, fonts requested later, or async updates started by `renderMath`. Use `createKaTeXRenderer()` and load `@jot-md/editor/math.css` for synchronous formula DOM. The host waits for any other resources it needs and owns pagination, printing, and capture.
- `layout()` only remeasures the mounted DOM. `refreshDiagrams(signal)` reruns plugins that opt in with `staticOutput: true`; it does not remeasure or wait for other resources. If width changes, call `layout()` and refresh diagrams if needed.
- `prepare` and `refreshDiagrams` reject promptly with `signal.reason` on abort, even if a plugin is still pending. Abort does not undo work already applied. The renderer ignores late results from the cancelled call; plugins should honor `signal` and return a detached node instead of mutating the mounted block. Cancel the previous call before starting a replacement.

## Events & Subpath Exports

| Need | API |
| --- | --- |
| Confirmed Markdown changes | `editor.onDocumentChange(({ value, revision, patch }) => ...)` (fires on revisions where `revision !== baseRevision`) |
| Executed commands | `editor.onCommandExecuted(({ id, userEvent }) => ...)` |
| Local input transactions | `input.onInputTransaction` |
| Session effects & diagnostics | `editor.subscribe(...)`, `editor.events.subscribe(...)`, `observability.onOperation` |
| Table programmatic edits & widths | `editor.insertTable()`, `editor.replaceTableCell()`, `editor.setTableColumnWidth()`, `editor.resetTableLayout()` |

For a metrics panel, set `observability: { detail: "summary", maxOperations: 64 }`. The default is `"full"` with 200 operations. Summary traces keep IDs, timings, counts and the latest analysis state. They omit raw edits, document patches and stage details, leave the patch and update arrays empty, and keep only the latest render and analysis stages per operation. The setting applies to live operation callbacks and `editor.events.snapshot`. It leaves document change events and undo history intact.

<details>
<summary>All package subpath exports</summary>

| Subpath | Purpose |
| --- | --- |
| `@jot-md/editor` | `MarkdownEditor`, core commands, theme/layout types, math/mermaid/heading-fold/table helpers |
| `@jot-md/editor/worker` | `bootstrapEditorWorker` |
| `@jot-md/editor/wasm` | Bundled Rust/Wasm module (`editor_wasm.js` + `.wasm`) |
| `@jot-md/editor/toolbar` | `createToolbarPlugin` |
| `@jot-md/editor/outline` | `mountOutline`, `createOutlinePlugin` |
| `@jot-md/editor/heading-fold` | `createHeadingFoldPlugin` |
| `@jot-md/editor/mermaid` | `createMermaidPlugin` |
| `@jot-md/editor/mermaid/elk` | `adaptiveFlowcharts` preset and lazy `loadMermaid` loader |
| `@jot-md/editor/math` · `/math/lazy` | `createKaTeXRenderer`, `createLazyKaTeXRenderer` |
| `@jot-md/editor/component` · `/commands` · `/table` | Component, command registry, and table command exports |
| `@jot-md/editor/render` | `StaticDocumentRenderer` and low-level DOM rendering |
| `@jot-md/editor/adapter` · `/source` · `/preview` · `/observability` | Low-level session, hosts, and telemetry |
| `@jot-md/editor/styles.css` · `/core.css` · `/math.css` | Stylesheets |

</details>

## Bundler Configuration (Vite)

When bundling for production with Vite, configure ES module Workers (`worker.format: "es"`). Optionally group `@lezer` and `@codemirror` into separate chunks to keep the main entry bundle small:

```js
export default {
  worker: { format: "es" },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "parser-vendor", test: /node_modules[\\/]@lezer[\\/]/, tags: ["$initial"], priority: 2 },
            { name: "editor-vendor", test: /node_modules[\\/]@codemirror[\\/]/, tags: ["$initial"], priority: 1 },
          ],
        },
      },
    },
  },
};
```

## Troubleshooting

- **The editor has 0 height or virtual scrolling stops working**: Ensure the `#editor` container has an explicit height (and `min-height: 0` inside Flex/Grid parents) so internal scrolling stays inside the editor rather than expanding the outer page.
- **Code fences like ```` ```ts ```` render as plain text instead of code blocks**: Add `{ id: "commonmark-fence-language", version: "1.0.0" }` to `session.syntaxProfile.enabledExtensions`. Without it, backtick fences require a space after the backticks (```` ``` ts ````).
- **Math formulas show raw LaTeX or unstyled symbols**: Pass `surface: { renderMath: createLazyKaTeXRenderer() }` and import `@jot-md/editor/math.css` (or `@jot-md/editor/styles.css` when `installStyles: false`).
- **`editor.confirmedValue` misses the last keystroke right after typing**: Call `await editor.input.settled()` before reading `editor.confirmedValue` for saving.
- **Worker or `.wasm` fails to load in Vite**: Verify `worker: { format: "es" }` is set in `vite.config.*` and that `editor.worker.ts` is loaded via `new Worker(new URL("./editor.worker.ts", import.meta.url), { type: "module" })`.

## Further Reading

- [Editor Interaction & Configuration](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/editor.md)
- [Markdown Dialect & Extensions](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/markdown.md)
- [Theming & Layout Customization](https://github.com/lin037/jot-md-engine/blob/main/docs/guides/theming.md)
