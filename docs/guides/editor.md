# Editor Interaction & Configuration

**English** · [简体中文](../zh-CN/guides/editor.md)

This guide covers how `MarkdownEditor` behaves across modes, keyboard shortcuts, search, tables, heading folding, document outline, focus management, and persistence. For installation and plugin setup, see the [Package Guide](../../packages/editor/README.md).

## Modes & Read-Only State

`MarkdownEditor` defaults to `split` mode (CodeMirror source on the left, rendered surface on the right, configured by `surfaceMode`).

- `await editor.setMode("live-preview")` switches between `"live-preview"`, `"split"`, `"source"`, `"preview"`, and `"pretext"`.
- `await editor.setSurfaceMode("pretext")` changes the right-hand surface in `split` mode.
- `editor.setReadOnly(true)` (or `input: { readOnly: true }`) blocks edits while keeping CodeMirror selection and search active (`editor.canEdit` reports whether editing is allowed). Use `mode: "preview"` when you want a read-only rendered view with no CodeMirror input pane.
- `editor.setValue(markdown)` replaces the entire document externally after `await editor.open()`.

## Keyboard Shortcuts & Search

Open the command palette (`Ctrl+Shift+P`) to search commands by name or ID, or launch the shortcut settings panel. On macOS, `Ctrl` refers to Control (`⌃`), `⌘` to Command, and `⌥` to Option.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Command palette | `Ctrl+Shift+P` | `Ctrl+Shift+P` |
| Find / Replace | `⌘F` / `Ctrl+Shift+H` | `Ctrl+F` / `Ctrl+Shift+H` |
| Next / Previous match | `Ctrl+G` / `Ctrl+Shift+G` | `F3` / `Shift+F3` |
| Go to source line | `Ctrl+Shift+L` | `Ctrl+Alt+G` |
| Select next occurrence | `Ctrl+Shift+D` | `Ctrl+D` |
| Undo / Redo | `⌘Z` / `⌘Shift+Z` | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Continue after / before block | `⌘Enter` / `⌘Shift+Enter` | `Ctrl+Enter` / `Ctrl+Shift+Enter` |
| Switch to Live Preview | `Ctrl+Shift+E` | `Ctrl+E` |
| Bold / Italic | `⌘B` / `⌘I` | `Ctrl+B` / `Ctrl+I` |
| Inline code / Link | `Ctrl+Shift+C` / `Ctrl+Shift+K` | `` Ctrl+` `` / `Ctrl+K` |
| Toggle task list | `Ctrl+Shift+9` | `Ctrl+Shift+9` |
| Toggle task completion | `⌘⌥Enter` | `Ctrl+Alt+Enter` |
| Set heading level 1–6 | `⌘1`–`⌘6` | `Ctrl+Alt+1`–`Ctrl+Alt+6` |
| Toggle heading fold (plugin) | `Ctrl+Shift+O` | `Ctrl+Alt+F` |

When the browser uses Command+number to switch tabs, use the heading toolbar or choose a different shortcut in the editor's shortcut settings.

### Opening a Link at the Cursor

Place a single caret inside a Markdown link or autolink in the editor and press `⌘Enter` on macOS or `Ctrl+Enter` on Windows and Linux. The command palette also exposes this action as `link.open`. When a link opens, the shortcut takes precedence over continuing after the block.

Set `livePreview.onOpenLink` to handle link opening in the host application. By default, the editor opens the link in a new tab.

### Viewing Images

In Live Preview, hover over an image and click the preview icon in its top-right corner. Use the viewer to switch images in document order, zoom, view at original size, or copy the current image's source. Click the image itself to edit its Markdown. Press Esc or click **Close** to return to your previous caret position.

### Search & Replace

Search operates directly on the Markdown source. In Live Preview, matches are highlighted in the rendered content when possible; if a match falls inside hidden syntax delimiters or raw formula markup, the block expands temporarily so you can see and edit it. All-match replacement (`Replace all`) is recorded as a single undo step. Search remains available in read-only mode.

In Preview and Pretext, **Find** keeps the rendered view open. Enter and Shift+Enter move between matches without changing the editor selection. The current match is highlighted in the preview; if it has no matching display text, the containing node is marked instead. Use an editable mode to replace text.

### Customizing Shortcuts

Each editor instance maintains an independent command registry. Customize or disable bindings at runtime:

```ts
editor.commands.configureShortcuts({
  "format.bold": null, // disable
  "format.italic": "Mod-Shift-i", // rebind (Mod = Command on macOS, Ctrl elsewhere)
});
```

The editor checks for conflicts before applying changes. To remember user shortcuts across sessions, persist the overrides you pass to `configureShortcuts` and reapply them when creating the next editor instance.

## Lists, Tasks & Images

- **Task lists**: Toggle task markers with `Ctrl+Shift+9` (`format.task-list`). When the cursor is on a task item or its continuation lines, toggle completion with `⌘⌥Enter` / `Ctrl+Alt+Enter` (`task.toggle-checked`) or click the checkbox directly in Live Preview.
- **Ordered list renumbering**: Run `list.renumber` (via command palette or the toolbar's More menu) inside an ordered list to normalize consecutive numbers starting from the first item's number (for example `9) A / 2) B / 2) C` becomes `9) A / 10) B / 11) C`) while preserving delimiters and nested items as one undo step.
- **Images**: Configure `saveImage` and `resolveImageSrc` on `MarkdownEditorOptions` to persist pasted or picked image files and map saved destinations to loadable URLs. See [Images](../../packages/editor/README.md#images).

## Tables

Tables are backed by Markdown pipe syntax and can be edited directly in place in Live Preview or in Split/Source mode. In Live Preview, pressing `Tab` on the last cell appends a new row and moves to its first cell; pressing `Enter` on the last row moves to or continues below the table.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Next / Previous cell | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| Row below / above (same column) | `Enter` / `Shift+Enter` | `Enter` / `Shift+Enter` |
| Move up / down in column | `⌥↑` / `⌥↓` | `Alt+↑` / `Alt+↓` |
| Insert row below / column right | `Ctrl+Shift+↓` / `Ctrl+Shift+→` | `Ctrl+Alt+↓` / `Ctrl+Alt+→` |
| Delete row / column | `⌘⌥Backspace` / `⌘⌥Shift+Backspace` | `Ctrl+Alt+Backspace` / `Ctrl+Alt+Shift+Backspace` |
| Clear cell | `⌥Shift+Backspace` | `Alt+Shift+Backspace` |

### Column Width Strategies & Persistence

Configure column sizing via `surface.table` (shared with Live Preview unless `livePreview.table` is set separately):

- `"content"` (default): Sizes columns based on cell content. Optional `fillRatio` (greater than `0`) guarantees a minimum share of the container width, giving extra space primarily to columns that benefit from wrapping.
- `"adaptive"`: Distributes column widths to fit the container width.
- `"fixed"`: Uses explicit widths provided by the host without automatic content measurement.

In adaptive mode, dragging an interior header divider redistributes space between the two adjacent columns. A grid wider than the viewport at minimum widths scrolls horizontally. Focus a divider and use the arrow keys to resize. Double-click it or press Enter to reset the table.

Pass the return value below to `surface.table`. The host supplies the document identifier, table lookup and storage. This example uses localStorage.

```ts
import type { TableLayoutOptions, TableWidthStorage } from "@jot-md/editor/table";

const storage: TableWidthStorage = {
  load(key) {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  },
  save(key, preference) {
    if (preference) localStorage.setItem(key, JSON.stringify(preference));
    else localStorage.removeItem(key);
  },
};

function tableOptions(documentKey: string, identify: (offset: number) => string | undefined): TableLayoutOptions {
  return {
    mode: "adaptive",
    resolveTableKey({ sourceRange }) {
      const table = identify(sourceRange.from);
      return table && JSON.stringify(["table-v1", documentKey, table]);
    },
    widthStorage: storage,
  };
}
```

Use the parsed document to implement `identify`, for example by fingerprinting the section and header. Return `undefined` for ambiguous matches to skip persistence. Offsets and runtime IDs alone can change across sessions. For async storage, preload preferences into memory, read synchronously in `load`, then queue writes in `save`.

`TableWidthPreference` contains `columns`, a reference width `basis`, and sparse `widths` pairs of column index and CSS pixels. A positive basis scales the widths with the viewport. Zero preserves pixels. Storage receives completed pointer or keyboard adjustments and `null` on reset. Automatic measurement, scrolling and viewport changes never write preferences. The Markdown remains unchanged. Existing `resolveColumnWidths` accepts pixels or `"auto"`. `onLayoutChange` still reports full snapshots including automatic measurements.

## Focus Navigation

You can bind shortcuts to switch keyboard focus smoothly between the editor, outline, toolbar, and custom host panels:

```ts
editor.commands.configureShortcuts({
  "focus.editor": "Mod-Shift-7",
  "focus.outline": "Mod-Shift-8",
  "focus.toolbar": "Mod-Shift-0",
});
```

- When the **outline** is focused, use `↑`/`↓` to move between headings, `←`/`→` to collapse or expand branches, `Home`/`End` to jump to the ends, and `Enter` to navigate to that section in the document.
- When the **toolbar** is focused, use `←`/`→`, `Home`/`End`, and `Enter` or `Space` to activate buttons.
- Returning focus to the editor (`focus.editor`) restores the active cursor/selection in edit modes or focuses the scroll viewport in preview mode.

To include your own side panels in the same shortcut system, call `editor.registerFocusTarget("focus.<name>", scopeElement, () => targetElement)`. It listens for focus shortcuts within `scopeElement`, focuses the returned element, and returns an unregister function (also cleaned up automatically on `editor.dispose()`).

## Heading Folding

Register `createHeadingFoldPlugin()` to allow collapsing sections under headings. Folding spans from the line after a root heading up to the next heading of the same or higher level. Fold state is synchronized across views and affects display only—select-all still selects hidden content, and search automatically unfolds matched sections.

## Saving & Lifecycle

`editor.value` immediately reflects unconfirmed edits in CodeMirror, whereas `editor.confirmedValue` holds the latest revision committed by the Rust/Wasm Worker. Always wait for pending input and IME composition to settle before persisting:

```ts
await editor.input.settled();
const revision = editor.revision;
const markdown = editor.confirmedValue;
await saveToHost(revision, markdown);
```

- Only mark the document as clean/saved if the document has not changed further while `saveToHost` was running.
- Both `value` and `confirmedValue` use LF (`\n`). To recover the original per-line endings, read `lineEndings` from the [protocol snapshot](../architecture/protocol.md#request--response-envelopes).
- On unmount, call `editor.dispose()` followed by `worker.terminate()`.

For CSS variables, typography metrics, and safe styling rules, see [Theming & Layout Customization](theming.md).
