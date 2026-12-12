import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { Extension, Text } from "@codemirror/state";
import {
  logicalScrollLeft,
  setLogicalScrollLeft,
} from "../../components/common/render-utils.js";

interface SourceLineAnchor {
  projectionFrom: number | undefined;
  readonly align: () => void;
  readonly dispose: () => void;
}
const sourceLines = new WeakMap<EditorView, SourceLineAnchor>();

export function sourceLineDestination(view: EditorView): number | undefined {
  return sourceLines.get(view)?.projectionFrom;
}

/** Restore the ordinary projection window while the jump still owns scroll alignment. */
export function restoreSourceLineProjectionWindow(view: EditorView): boolean {
  const anchor = sourceLines.get(view);
  if (anchor?.projectionFrom === undefined) return false;
  anchor.projectionFrom = undefined;
  return true;
}

/** Keep an explicit source destination through pending Markdown projections and widget measurements. */
export function revealSourceLine(view: EditorView, offset: number, livePreview: boolean): (() => void) | undefined {
  markLivePreviewUserScroll(view);
  const scroll = view.scrollDOM;
  const margin = view.documentPadding.top;
  view.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: "start", yMargin: margin }) });
  if (!livePreview) return;
  const align = () => {
    if (sourceLines.get(view)?.align !== align) return;
    const { node } = view.domAtPos(offset, 1);
    const row = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest(".cm-line");
    const y = row && view.posAtDOM(row) === offset ? row.getBoundingClientRect().top :
      view.documentTop + view.lineBlockAt(offset).top;
    const delta = (y - scroll.getBoundingClientRect().top) / view.scaleY - scroll.clientTop - margin;
    const top = Math.max(0, Math.min(scroll.scrollTop + delta, scroll.scrollHeight - scroll.clientHeight));
    if (Math.abs(scroll.scrollTop - top) > 1) scroll.scrollTop = top;
  };
  const observer = new ResizeObserver(align);
  const anchor: SourceLineAnchor = {
    projectionFrom: offset,
    align,
    dispose: () => {
      observer.disconnect();
      scroll.removeEventListener("scroll", align);
    },
  };
  sourceLines.set(view, anchor);
  observer.observe(view.contentDOM);
  // WebKit can adjust the scroll offset without changing the content size.
  scroll.addEventListener("scroll", align, { passive: true });
  return () => {
    // An older navigation can finish after a newer one has installed its anchor.
    if (sourceLines.get(view) === anchor) releaseSourceLine(view);
  };
}

export function releaseSourceLine(view: EditorView): void {
  sourceLines.get(view)?.dispose();
  sourceLines.delete(view);
}

const userScrollEpochs = new WeakMap<EditorView, number>();

/** Invalidate delayed anchor restoration before a newer scroll or navigation. */
export function markLivePreviewUserScroll(view: EditorView): void {
  releaseSourceLine(view);
  userScrollEpochs.set(view, (userScrollEpochs.get(view) ?? 0) + 1);
}

/**
 * Live Preview 的滚动几何仍由 CodeMirror 持有。
 *
 * 源码行和 Preview widget 切换时，CodeMirror 会重建 line block；直接保存
 * `scrollTop` 会把用户当前看到的内容推开，直接依赖隐藏源码位置又可能被
 * CM 的原生 selection scroll 拉到首尾。这里保存可见 line block 的源码锚点
 * 和其局部偏移，在 decoration/layout 更新后把同一视觉锚点放回去。它不是
 * 第二套虚拟高度轴，也不接管正常滚动。
 */
export interface LivePreviewViewportAnchor {
  readonly sourceOffset: number;
  readonly sourceEnd: number;
  readonly blockOffset: number;
  readonly scrollLeft: number;
}

export function captureLivePreviewViewport(view: EditorView): LivePreviewViewportAnchor {
  let documentTop = view.scrollDOM.scrollTop + view.documentPadding.top;
  let block = view.lineBlockAtHeight(documentTop);
  // lineBlockAtHeight may synchronously flush CodeMirror's pending measure,
  // including an explicit scrollIntoView. Capture the *new* viewport if that
  // happened; combining the old scrollTop with the new height map would later
  // restore an obsolete anchor and undo the requested navigation.
  const measuredTop = view.scrollDOM.scrollTop + view.documentPadding.top;
  if (Math.abs(measuredTop - documentTop) > 0.5) {
    documentTop = measuredTop;
    block = view.lineBlockAtHeight(documentTop);
  }
  return {
    sourceOffset: block.from,
    sourceEnd: block.to,
    blockOffset: documentTop - block.top,
    scrollLeft: view.scrollDOM.scrollLeft,
  };
}

export function restoreLivePreviewViewport(
  view: EditorView,
  anchor: LivePreviewViewportAnchor,
): void {
  const block = view.lineBlockAt(anchor.sourceOffset);
  // A window change may replace native source rows with one opaque widget.
  // The old in-row offset has no meaning inside that different line block.
  const requestedTop = block.from === anchor.sourceOffset && block.to === anchor.sourceEnd
    ? block.top + anchor.blockOffset - view.documentPadding.top
    : view.scrollDOM.scrollTop;
  const maximumTop = Math.max(0, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight);
  const targetTop = clamp(requestedTop, 0, maximumTop);
  // Setting scrollTop/scrollLeft even when the value is unchanged is observable
  // in some browser/IME combinations and can feed the direct scrollbar back
  // into the editor. Keep viewport preservation idempotent.
  if (Math.abs(view.scrollDOM.scrollTop - targetTop) > 0.5) {
    view.scrollDOM.scrollTop = targetTop;
  }
  if (Math.abs(view.scrollDOM.scrollLeft - anchor.scrollLeft) > 0.5) {
    view.scrollDOM.scrollLeft = anchor.scrollLeft;
  }
}

interface PaintedLineAnchor {
  readonly element: HTMLElement;
  readonly position: number;
  readonly top: number;
  readonly bottom: number;
}

const paintedLayout = new WeakMap<EditorView, LivePreviewLayout>();

class LivePreviewLayout {
  #lines: readonly PaintedLineAnchor[] = [];
  #pending: { readonly doc: Text; readonly epoch: number; readonly top: number; readonly bottom: number } | undefined;
  #queued = false;
  #explicitAnchor = false;
  readonly #observer: MutationObserver | undefined;
  readonly #measurement = {
    read: () => {
      if (!this.#queued) {
        this.#queued = true;
        queueMicrotask(() => { if (this.#queued) this.finish(); });
      }
    },
  };

  constructor(readonly view: EditorView, readonly isEnabled: () => boolean) {
    paintedLayout.set(view, this);
    const Observe = view.dom.ownerDocument.defaultView?.MutationObserver;
    if (Observe !== undefined) {
      this.#observer = new Observe(records => {
        if (this.isEnabled() && view.dom.isConnected && !view.compositionStarted &&
            records.some(({ target }) => {
              const element = target.nodeType === 1 ? target as Element : target.parentElement;
              const widget = element?.closest(".jot-live-preview-widget");
              return widget != null && view.contentDOM.contains(widget);
            }) &&
            Math.abs(view.contentDOM.getBoundingClientRect().height / view.scaleY - view.contentHeight) > 1) {
          measureLivePreviewLayout(view);
        }
      });
      this.#observer.observe(view.contentDOM, { childList: true, characterData: true, attributes: true, subtree: true });
    }
    this.schedule();
  }

  update(update: ViewUpdate): void {
    if (!this.isEnabled() || update.docChanged || update.selectionSet) this.invalidate();
    if (!this.isEnabled() || !(update.viewportChanged || update.geometryChanged)) return;
    if (update.transactions.length === 0) this.begin();
    this.schedule();
  }

  begin(): void {
    const { view } = this;
    const scroll = view.scrollDOM;
    const top = scroll.scrollTop, bottom = top + scroll.clientHeight;
    if (this.#pending === undefined && !this.#explicitAnchor && this.isEnabled() &&
        !view.compositionStarted && !sourceLines.has(view) && this.#lines.length > 0 &&
        top > 0 && bottom < scroll.scrollHeight - 1) {
      this.#pending = { doc: view.state.doc, epoch: userScrollEpochs.get(view) ?? 0, top, bottom };
    }
  }

  schedule(): void {
    this.view.requestMeasure(this.#measurement);
  }

  invalidate(): void {
    this.#pending = undefined;
    this.#lines = [];
  }

  withExplicitAnchor(action: () => void): void {
    const previous = this.#explicitAnchor;
    this.#explicitAnchor = true;
    this.invalidate();
    try {
      action();
    } finally {
      this.#explicitAnchor = previous;
      if (!previous) this.schedule();
    }
  }

  finish(): void {
    this.#queued = false;
    const pending = this.#pending;
    this.#pending = undefined;
    const { view } = this;
    const scroll = view.scrollDOM;
    if (this.#explicitAnchor || !this.isEnabled() || !scroll.isConnected) return;
    if (view.compositionStarted) {
      this.invalidate();
      return;
    }
    const paneTop = scroll.getBoundingClientRect().top + scroll.clientTop * view.scaleY;
    if (pending !== undefined && pending.doc === view.state.doc && !sourceLines.has(view) &&
        pending.epoch === (userScrollEpochs.get(view) ?? 0)) {
      const inView = this.#lines.filter(line => line.bottom > pending.top && line.top < pending.bottom);
      const candidates = [...inView.filter(line => line.top >= pending.top), ...inView.filter(line => line.top < pending.top)];
      for (const { element, position, top } of candidates) {
        if (!view.contentDOM.contains(element) || view.posAtDOM(element) !== position) continue;
        const actual = (element.getBoundingClientRect().top - paneTop) / view.scaleY;
        const residual = actual - (top - pending.top);
        if (Math.abs(residual) > 1) scroll.scrollTop += residual;
        break;
      }
    }
    const top = scroll.scrollTop;
    const lines: PaintedLineAnchor[] = [];
    for (const element of view.contentDOM.querySelectorAll<HTMLElement>(".cm-line, .jot-live-preview-widget--block:not([aria-hidden=true])")) {
      const bounds = element.getBoundingClientRect();
      if (bounds.height === 0 || (element.classList.contains("cm-line") && !element.textContent?.trim())) continue;
      lines.push({ element, position: view.posAtDOM(element), top: top + (bounds.top - paneTop) / view.scaleY,
        bottom: top + (bounds.bottom - paneTop) / view.scaleY });
    }
    this.#lines = lines;
  }

  destroy(): void {
    this.invalidate();
    this.#observer?.disconnect();
    paintedLayout.delete(this.view);
  }
}

export function createLivePreviewLayoutMeasurement(isEnabled: () => boolean): Extension {
  return [
    ViewPlugin.define(view => new LivePreviewLayout(view, isEnabled)),
    EditorView.scrollHandler.of(view => {
      paintedLayout.get(view)?.invalidate();
      return false;
    }),
  ];
}

export function measureLivePreviewLayout(view: EditorView, action?: () => void): void {
  const layout = paintedLayout.get(view);
  layout?.begin();
  action?.();
  view.requestMeasure();
  if (!view.compositionStarted) {
    view.lineBlockAtHeight(view.scrollDOM.scrollTop);
    layout?.finish();
  }
}

function withExplicitLayoutAnchor(view: EditorView, action: () => void): void {
  const layout = paintedLayout.get(view);
  if (layout === undefined) action();
  else layout.withExplicitAnchor(action);
}

/** Compensate only the synchronous movement of a focused native caret below an async block.
 * Sampling at commit time respects any scroll or selection change during rendering. */
export function preserveVisibleCaret(view: EditorView, sourceEnd: number, commit: () => void): void {
  const commitAndMeasure = () => measureLivePreviewLayout(view, commit);
  const selection = view.state.selection.main;
  if (!view.hasFocus || view.composing || !selection.empty || selection.head < sourceEnd || sourceLines.has(view)) {
    commitAndMeasure();
    return;
  }
  const native = view.dom.ownerDocument.getSelection();
  const caret = native?.rangeCount === 1 && native.isCollapsed ? native.getRangeAt(0) : undefined;
  if (!caret || !view.contentDOM.contains(caret.startContainer)) {
    commitAndMeasure();
    return;
  }
  let measure = () => caret.getBoundingClientRect();
  let before = measure();
  if (before.height === 0) {
    // An empty native line can have a collapsed DOM range with no box.
    // Its physical CodeMirror row still anchors the cursor below the diagram.
    const { node } = view.domAtPos(selection.head);
    const row = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest(".cm-line");
    if (row && view.posAtDOM(row) === view.state.doc.lineAt(selection.head).from) {
      measure = () => row.getBoundingClientRect();
      before = measure();
    }
  }
  const pane = view.scrollDOM.getBoundingClientRect();
  if (!before.height || before.top < pane.top || before.bottom > pane.bottom) {
    commitAndMeasure();
    return;
  }
  withExplicitLayoutAnchor(view, () => {
    commitAndMeasure();
    const after = measure();
    if (after.height && Math.abs(after.top - before.top) >= 1) {
      view.scrollDOM.scrollTop += (after.top - before.top) / view.scaleY;
    }
  });
}

/** 在同步更新后立即恢复一次，并在浏览器完成下一轮布局后再确认一次。 */
export function preserveLivePreviewViewport(
  view: EditorView,
  action: () => void,
): void {
  withExplicitLayoutAnchor(view, () => preserveSourceViewport(view, action));
}

function preserveSourceViewport(view: EditorView, action: () => void): void {
  const line = sourceLines.get(view);
  if (line) {
    action();
    line.align();
    return;
  }
  const userScrollEpoch = userScrollEpochs.get(view) ?? 0;
  const anchor = captureLivePreviewViewport(view);
  action();
  // The action may itself be an explicit navigation (for example Find Next).
  // Its new scroll intent takes precedence over this older captured anchor.
  if ((userScrollEpochs.get(view) ?? 0) !== userScrollEpoch) return;
  restoreLivePreviewViewport(view, anchor);
  const firstTop = view.scrollDOM.scrollTop;
  const requestFrame = view.dom.ownerDocument.defaultView?.requestAnimationFrame;
  requestFrame?.(() => {
    // 用户如果在这一个 frame 内主动滚动，不覆盖他的输入；否则修正由
    // widget 高度、字体或图片加载引起的二次布局偏移。
    if (
      (userScrollEpochs.get(view) ?? 0) === userScrollEpoch &&
      Math.abs(view.scrollDOM.scrollTop - firstTop) < 2 &&
      // A layout pass may move CM to a different virtual viewport while the
      // physical scrollTop remains unchanged. The old source anchor is no
      // longer supported by the current height map in that case; leave the
      // correction to CM instead of jumping to its stale estimated position.
      view.viewport.from <= anchor.sourceOffset && anchor.sourceOffset <= view.viewport.to
    ) {
      restoreLivePreviewViewport(view, anchor);
    }
  });
}

/**
 * Reveal the projected caret, not the hidden Markdown range represented by the
 * table widget. CodeMirror cannot derive this geometry from a mapped block
 * replacement, especially for a virtualized table whose active row may be near
 * the end of a very tall widget.
 */
export function revealLivePreviewTableCaret(
  view: EditorView,
  cell: HTMLElement,
  margin = 8,
  center = false,
): boolean {
  if (!cell.isConnected || !view.dom.contains(cell)) return false;
  const scroll = view.scrollDOM;
  const viewport = scroll.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const caretTop = cellRect.top + cssPixels(
    cell.style.getPropertyValue("--jot-live-table-caret-block-start"),
  );
  const caretHeight = Math.max(
    1,
    cssPixels(cell.style.getPropertyValue("--jot-live-table-caret-height")) ||
      Math.min(cellRect.height, 16),
  );
  const caretBottom = caretTop + caretHeight;
  let visibleTop = viewport.top + scroll.clientTop + Math.max(0, margin);
  const visibleBottom = viewport.bottom - Math.max(0, margin);
  const table = cell.closest<HTMLElement>(".jot-table");
  const header = table?.querySelector<HTMLElement>(".jot-table-grid-header");
  if (header !== null && header !== undefined && !header.contains(cell)) {
    const headerRect = header.getBoundingClientRect();
    if (headerRect.top <= visibleTop + 1 && headerRect.bottom > visibleTop) {
      visibleTop = Math.min(visibleBottom, headerRect.bottom + Math.max(0, margin));
    }
  }
  const verticalDelta = center
    ? (caretTop + caretBottom - visibleTop - visibleBottom) / (2 * view.scaleY)
    : nearestRevealDelta(caretTop, caretBottom, visibleTop, visibleBottom);
  if (verticalDelta !== 0) {
    const maximum = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    scroll.scrollTop = clamp(scroll.scrollTop + verticalDelta, 0, maximum);
  }

  let horizontalChanged = false;
  if (table !== null && table !== undefined && table.scrollWidth > table.clientWidth) {
    const tableRect = table.getBoundingClientRect();
    const caretLeft = cellRect.left + cssPixels(
      cell.style.getPropertyValue("--jot-live-table-caret-inline-start"),
    );
    const horizontalMargin = Math.max(4, margin);
    const visibleLeft = Math.max(
      viewport.left + horizontalMargin,
      tableRect.left + table.clientLeft + horizontalMargin,
    );
    const visibleRight = Math.min(
      viewport.right - horizontalMargin,
      tableRect.right - horizontalMargin,
    );
    const horizontalDelta = nearestRevealDelta(
      caretLeft,
      caretLeft + 1,
      visibleLeft,
      visibleRight,
    );
    if (horizontalDelta !== 0) {
      const before = logicalScrollLeft(table);
      setLogicalScrollLeft(table, before + horizontalDelta);
      horizontalChanged = Math.abs(logicalScrollLeft(table) - before) >= 0.5;
    }
  }
  return verticalDelta !== 0 || horizontalChanged;
}

/** Minimal delta that reveals a target interval inside a viewport interval. */
export function nearestRevealDelta(
  targetStart: number,
  targetEnd: number,
  viewportStart: number,
  viewportEnd: number,
): number {
  if (
    !Number.isFinite(targetStart) || !Number.isFinite(targetEnd) ||
    !Number.isFinite(viewportStart) || !Number.isFinite(viewportEnd) ||
    viewportEnd <= viewportStart
  ) {
    return 0;
  }
  if (targetStart < viewportStart) return targetStart - viewportStart;
  if (targetEnd > viewportEnd) return targetEnd - viewportEnd;
  return 0;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function cssPixels(value: string | undefined): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}
