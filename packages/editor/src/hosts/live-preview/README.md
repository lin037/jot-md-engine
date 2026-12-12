# Live Preview Host (`hosts/live-preview`)

**English** · [简体中文](README.zh-CN.md)

`LivePreviewController` coordinates CodeMirror 6 state, selections, and visible ranges to schedule projections from the Worker. `planner.ts` turns confirmed `RenderNode` trees into CodeMirror decoration plans, and `widget.ts` delegates rich block widgets to the shared `RenderRuntime`, while CodeMirror remains the single owner of editable text and undo history.

## Source Reveal & Selection

- Placing the caret inside a normal block reveals its raw Markdown syntax; moving out restores the rendered view.
- Multi-block selections and Select All work directly over the rendered view without forcing an entire large document to expand at once.
- Opening and closing delimiters for fenced code and math blocks carry guarded boundaries; pressing Arrow Up from the first content line moves cleanly into the opening delimiter line.
- Elements carry `data-jot-source-from` and `data-jot-source-to` attributes so pointer clicks map accurately to UTF-16 source offsets.

## Tables & IME Composition

- Each table mounts a single root widget whose interactive cell and delimiter ranges come from the confirmed projection.
- Clicking a cell updates the underlying CodeMirror selection, which `TableGrid` reflects visually. During active IME composition, a single host-level transient surface captures composition text before committing an atomic transaction.
- Deleting across an entire table is allowed; partial edits that cross table delimiters are intercepted to preserve Markdown structure.

## Revision & Measurement Safety

During rapid input or paste bursts, CodeMirror may advance ahead of Worker confirmation. Untouched widgets remain mounted while position-sensitive table actions pause until revisions catch up, and out-of-date projection patches are discarded automatically.

`SyntaxBlockIndex` resolves visible root blocks, `ProjectionStore` fetches only the needed windows, and `layout/pretext` estimates off-screen block heights. The browser's measured geometry takes over once the DOM is mounted.

During scrolling, Live Preview measures window changes and asynchronous widget layout changes before paint. If CodeMirror's measurement still moves an already-painted element, the host corrects only the residual displacement of that same element, relative to the user's new scroll position. Native input and composition stay with CodeMirror, and a commit preserving a visible caret or an explicit destination does not compete with the generic viewport anchor. This applies at the host boundary rather than in individual renderers.

In read-only Preview, the outer virtual list owns the document extent and its end anchor. An inner list can anchor a mounted item only while that item contains the viewport's leading edge; it does not compensate for a change outside its own visible window.
