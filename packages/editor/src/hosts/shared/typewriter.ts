import { Facet, Transaction } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

export const typewriterModeEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.includes(true),
});

const space = "--jot-typewriter-space";

/** Leave room below the last text row so it can scroll to the center. */
const typewriterSpace = ViewPlugin.fromClass(class {
  readonly #dom: HTMLElement;
  readonly #scroll: HTMLElement;
  #frame: number | undefined;
  readonly #resize: ResizeObserver | undefined;

  constructor(view: EditorView) {
    this.#dom = view.dom;
    this.#scroll = view.scrollDOM;
    this.#dom.addEventListener("wheel", this.#cancelFollow, { passive: true });
    this.#dom.addEventListener("pointerdown", this.#cancelFollow, { passive: true });
    const ResizeObserverType = view.dom.ownerDocument.defaultView?.ResizeObserver;
    this.#resize = ResizeObserverType === undefined ? undefined : new ResizeObserverType(this.#measureSpace);
    this.#resize?.observe(this.#scroll);
    queueMicrotask(() => {
      if (view.plugin(typewriterSpace) === this) this.#measureSpace();
    });
  }

  update({ view, state, docChanged, transactions }: ViewUpdate): void {
    const { doc, selection } = state;
    if (!docChanged || state.readOnly || selection.ranges.length !== 1 || !selection.main.empty ||
        !transactions.some(typewriterInput)) return;
    const window = this.#dom.ownerDocument.defaultView;
    if (window === null) return;
    this.#cancelFollow();
    // Live Preview may redraw the current row while accepting the edit.
    // Request centering after CodeMirror has had a chance to measure it.
    this.#frame = window.requestAnimationFrame(() => {
      this.#frame = undefined;
      if (view.state.doc === doc && selection.eq(view.state.selection) &&
          !view.state.readOnly && this.#scroll.clientHeight > 0) {
        this.#measureSpace();
        view.dispatch({ effects: EditorView.scrollIntoView(selection.main, { y: "center" }) });
      }
    });
  }

  #measureSpace = (): void => {
    const height = this.#scroll.clientHeight;
    if (height > 0) {
      const padding = `${height / 2}px`;
      if (this.#scroll.style.getPropertyValue(space) !== padding) this.#scroll.style.setProperty(space, padding);
    }
  };

  #cancelFollow = (): void => {
    if (this.#frame !== undefined) {
      this.#dom.ownerDocument.defaultView?.cancelAnimationFrame(this.#frame);
      this.#frame = undefined;
    }
  };

  destroy(): void {
    this.#cancelFollow();
    this.#dom.removeEventListener("wheel", this.#cancelFollow);
    this.#dom.removeEventListener("pointerdown", this.#cancelFollow);
    this.#resize?.disconnect();
    this.#scroll.style.removeProperty(space);
  }
});

export const typewriterMode = [
  typewriterModeEnabled.of(true),
  typewriterSpace,
  EditorView.contentAttributes.of((view) => view.state.readOnly
    ? null : { "data-jot-typewriter": "" }),
  EditorView.theme({
    // Keep the host's top inset so writing starts at the usual position.
    ".cm-content[data-jot-typewriter]": { paddingBlockEnd: `var(${space}, 0px) !important` },
  }),
  EditorView.scrollHandler.of((view, selection, { y }) => {
    if (y !== "center" || !selection.empty || view.state.doc.lineAt(selection.head).length !== 0) return false;
    // The native scroll target can resolve the end of a newly created blank
    // line to the preceding visual row. Use its physical line box instead.
    const { node } = view.domAtPos(selection.head);
    const row = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest(".cm-line");
    if (!row || view.posAtDOM(row) !== selection.head) return false;
    const caret = row.getBoundingClientRect();
    if (caret.height === 0) return false;
    const scroll = view.scrollDOM;
    const top = scroll.getBoundingClientRect().top;
    const delta = ((caret.top + caret.bottom) / 2 - top) / view.scaleY - scroll.clientHeight / 2;
    if (Math.abs(delta) > 0.5) scroll.scrollTop += delta;
    return true;
  }),
];

function typewriterInput(transaction: Transaction): boolean {
  if (!transaction.docChanged) return false;
  const event = transaction.annotation(Transaction.userEvent);
  if (event === "input.api" || event === "input.engine-sync" || event === "input.replace") return false;
  return transaction.isUserEvent("input") || transaction.isUserEvent("delete") ||
    transaction.isUserEvent("undo") || transaction.isUserEvent("redo");
}
