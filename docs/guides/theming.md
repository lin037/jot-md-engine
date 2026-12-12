# Theming & Layout Customization

**English** · [简体中文](../zh-CN/guides/theming.md)

Jot splits styling into two clear responsibilities:

- **Colors & visual theme** are controlled via `--jot-*` CSS custom properties or `theme.colors` / `setTheme({ colors })`.
- **Geometry & typography** (`fontFamily`, `fontSize`, line heights, and paddings) are controlled via `theme.layout` / `setLayoutStyle(...)` so that real DOM lines and off-screen height estimation stay in sync.

## Host Container Setup

Add a custom class to your editor mount element (Jot automatically adds `.jot-markdown-editor`) so overrides stay scoped to that instance:

```css
.notes-editor {
  height: min(76vh, 48rem);
  min-height: 0;
  --jot-background: #fcfcfa;
  --jot-text-color: #202726;
  --jot-link-color: #086c60;
  --jot-quote-border: #80a79e;
  --jot-code-background: #edf1ee;
}

.notes-editor[data-theme="dark"] {
  color-scheme: dark;
  --jot-background: #1f2522;
  --jot-text-color: #e6ebe3;
  --jot-link-color: #8fd3b5;
  --jot-quote-background: #27322c;
  --jot-quote-border: #5f786a;
  --jot-code-background: #28302b;
  --jot-selection-background: #385547;
}

.notes-editor .jot-md-heading { color: #183e36; }
.notes-editor .jot-table-toolbar__button { border-color: #80a79e; }
```

> **Important**: Inside Flex or Grid layouts, give the editor container an explicit height and `min-height: 0`. If the container grows unbounded, the outer page takes over scrolling and disables the editor's virtualized scroll viewport.

## Colors

Set `--jot-*` CSS variables on your host element, pass `theme.colors` during construction, or update colors at runtime via `await editor.setTheme({ colors: ... })`. Pass `null` for any property to clear an inline override and fall back to your CSS stylesheet.

| `theme.colors` key | CSS Custom Property |
| --- | --- |
| `background` / `text` | `--jot-background` / `--jot-text-color` |
| `codeBackground` / `muted` / `link` | `--jot-code-background` / `--jot-muted-color` / `--jot-link-color` |
| `quote` / `quoteBackground` / `quoteBorder` | `--jot-quote-color` / `--jot-quote-background` / `--jot-quote-border` |
| `searchMatch` / `searchCurrent` / `selection` | `--jot-search-match` / `--jot-search-match-selected` / `--jot-selection-background` |

### Syntax Highlighting Colors

Set these CSS custom properties on the editor mount element. The same palette applies across languages, in Source, Live Preview, and read-only code previews. It also applies to LaTeX when a formula's source is visible.

| CSS custom property | Used for |
| --- | --- |
| `--jot-syntax-keyword` | Keywords such as `const` and `SELECT`, and LaTeX commands such as `\frac` |
| `--jot-syntax-string` | Strings and regular expressions |
| `--jot-syntax-number` | Numeric literals |
| `--jot-syntax-comment` | Comments |
| `--jot-syntax-name` | Names such as CSS properties, recognized Shell commands, and command-line flags |
| `--jot-syntax-type` | Types, tags, and LaTeX environment names |
| `--jot-syntax-operator` | Operators and LaTeX grouping or script markers |

```css
.notes-editor {
  --jot-syntax-keyword: #694395;
  --jot-syntax-comment: #52636f;
}

.notes-editor[data-theme="dark"] {
  color-scheme: dark;
  --jot-syntax-keyword: #d6a6ff;
  --jot-syntax-comment: #9caec3;
}
```

Omitted variables use the built-in palette for the current `color-scheme`. Changing these values at runtime updates the foreground colors without reparsing the source.

## Typography, Line Heights & Spacing

Pass typography and metric overrides via `theme.layout` or `editor.setLayoutStyle(...)`. Jot applies these settings consistently to CSS and to its off-screen layout estimator so virtualized scrolling stays accurate:

```ts
await editor.setLayoutStyle({
  fontFamily: "system-ui, sans-serif",
  fontSize: 16,
  codeBlockWrap: "scroll", // or "wrap"
  metrics: {
    paragraphLineHeight: 26,
    blankLineHeight: 26,
    paragraphPaddingX: 8,
    headingLineHeights: [34, 32, 30, 28, 26, 26], // H1..H6 in px
    codeLineHeight: 24,
    blockGap: 0,
  },
});
```

| Area | `metrics` fields |
| --- | --- |
| Text, blanks, headings, rules | `paragraphLineHeight`, `paragraphPaddingX`, `blankLineHeight`, `headingLineHeights`, `thematicHeight` |
| Blocks & boundaries | `blockGap`, `boundaryWidth` |
| Quotes & lists | `quotePaddingX`, `quotePaddingY`, `quoteMinContentWidth`, `listIndent`, `listMinContentWidth` |
| Code & math | `codeLineHeight`, `codePaddingY`, `mathLineHeight`, `mathPaddingY` |
| Tables | `tableHeaderHeight`, `tableRowHeight`, `tableToolbarHeight`, `tableFrame` |
| Images | `imageFallbackHeight`, `imageMaxHeight` |

- Call `await editor.invalidateLayout()` after loading custom web fonts or resizing host layouts externally.
- Provide image dimensions or aspect ratios ahead of load via `surface.resolveImageMetadata` to prevent scroll shifts.
- Full TypeScript definitions are in [theme.ts](../../packages/editor/src/component/theme.ts) and [options.ts](../../packages/editor/src/layout/pretext/options.ts).

## Document Outline, Toolbar & Fold Controls

### Document Outline

Attach your own class to the outline container (for example `.notes-outline`). The outline inherits `font` and `color` from its container and exposes the following CSS variables:

```css
.notes-outline {
  font: 14px/1.4 system-ui, sans-serif;
  color: #202726;
  --jot-outline-max-height: 20rem;
  --jot-outline-indent: 1em;
  --jot-outline-accent: #086c60;
  --jot-outline-highlight: #e7f1ed;
}
```

Pass `{ rowHeight: 36 }` to `mountOutline` or `createOutlinePlugin` to customize row height.

### Toolbar & Heading Folding Variables

- **Toolbar** (`.jot-editor-toolbar`): `--jot-toolbar-background`, `--jot-toolbar-text`, `--jot-toolbar-accent`, `--jot-toolbar-gap`, `--jot-toolbar-padding`, `--jot-toolbar-button-size`, `--jot-toolbar-button-radius`, `--jot-toolbar-icon-size`.
- **Heading fold controls** (`.jot-heading-fold-button`): `--jot-heading-fold-gutter-width`, `--jot-heading-fold-button-size`, `--jot-heading-fold-color`, `--jot-heading-fold-hover-background`, `--jot-heading-fold-focus-color`, `--jot-heading-fold-offset`, `--jot-heading-fold-opacity`.

### Motion

Set these variables on the editor mount or a parent. Toolbar and image button backgrounds transition over `80ms`. Toolbar pickers and status hints fade in over `100ms`. Both use `ease-out` by default. Use `0ms` for an immediate change. The system’s reduced-motion preference disables these effects even when the theme specifies a duration.

```css
.my-editor {
  --jot-motion-control: 60ms;
  --jot-motion-popup: 0ms;
  --jot-motion-easing: linear;
}
```

The controls accept input immediately. These variables leave the document, caret, scrolling and layout measurements unchanged.

## Selectors & Layout Guardrails

| Element | CSS Selector |
| --- | --- |
| Editor root & state | `.jot-markdown-editor`, `[data-jot-editor-mode]`, `[data-jot-editor-read-only]` |
| Semantic block kinds | `.jot-md-paragraph`, `.jot-md-heading`, `.jot-md-list-item`, `.jot-md-block-quote`, `.jot-md-fenced-code` |
| Rich content & wrappers | `.jot-image` / `.jot-md-image`, `.jot-math-inline` / `.jot-md-inline-math`, `.jot-math-block` / `.jot-md-math-block`, `.jot-katex`, `.jot-table` / `.jot-md-table` |
| Live Preview inline marks | `.jot-live-preview-strong`, `.jot-live-preview-emphasis`, `.jot-live-preview-link` (and `jot-live-preview-source-*` when active) |
| Numbered code lines | `.jot-code-line[data-jot-line-number]` |
| Table UI | `.jot-table-toolbar`, `.jot-table-toolbar__button`, `.jot-table-row`, `.jot-table-cell` |
| Toolbar & Outline | `.jot-editor-toolbar`, `.jot-editor-toolbar__button`, `.jot-outline-host`, `.jot-outline__row` |

Always scope overrides to your mount class and **avoid overriding geometric CSS properties directly** (`margin`, `padding`, `line-height`, `white-space` on `.cm-line` or blocks; `height`/`position`/`transform` on virtual spacers; `min-width` on table cells; or `overflow` on internal scrollers). Use `setLayoutStyle()`, `setTableColumnWidth()`, and `codeBlockWrap` so DOM rendering and off-screen height estimation stay in sync.
