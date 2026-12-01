import type { ProjectionSlice, RenderNode } from "@jot-md/editor-protocol";
import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { EditorDocumentSession } from "../../adapter/session.js";
import { highlightSource, maximumHighlightUnits, requestSourceTokens, tokensInRange,
  type HighlightSource, type SourceToken } from "../../components/source-highlight/index.js";
import { sourceSnapshot } from "../shared/source-snapshot.js";

const maximumRootRequests = 8;
const maximumQuoteRows = 80;
const rememberedRequests = 128;

const applyHighlights = StateEffect.define<DecorationSet>();
const highlightMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    if (transaction.docChanged) marks = marks.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(applyHighlights)) marks = effect.value;
    return marks;
  },
  provide: field => EditorView.decorations.from(field),
});

export function sourceHighlighting(session: EditorDocumentSession): Extension {
  return [highlightMarks, ViewPlugin.fromClass(class {
    readonly #window: Window;
    readonly #unsubscribe: () => void;
    #planFrame = 0;
    #paintFrame = 0;
    #signature = "";
    #document: EditorView["state"]["doc"] | undefined;
    #controller = new AbortController();
    #projectionInFlight = false;
    #disposed = false;
    #attemptedRevision = -1;
    readonly #attempted = new Set<string>();
    readonly #afterComposition = () => this.#schedule();

    constructor(readonly view: EditorView) {
      this.#window = view.dom.ownerDocument.defaultView!;
      view.contentDOM.addEventListener("compositionend", this.#afterComposition);
      this.#unsubscribe = session.subscribe(effect => {
        if (effect.projectionChanged || effect.documentPatch || effect.analysisUpdate) this.#schedule();
      });
      this.#schedule();
    }

    update(update: ViewUpdate) {
      if (update.docChanged && this.#document) this.#controller.abort();
      if (update.viewportChanged || update.geometryChanged ||
          (update.selectionSet && this.view.contentDOM.classList.contains("jot-live-preview-content"))) {
        this.#schedule();
      }
    }

    destroy() {
      this.#disposed = true;
      this.#unsubscribe();
      this.view.contentDOM.removeEventListener("compositionend", this.#afterComposition);
      this.#controller.abort();
      this.#window.cancelAnimationFrame(this.#planFrame);
      this.#window.cancelAnimationFrame(this.#paintFrame);
    }

    #schedule() {
      if (this.#disposed || this.#planFrame) return;
      this.#planFrame = this.#window.requestAnimationFrame(() => {
        this.#planFrame = 0;
        this.#plan();
      });
    }

    #plan() {
      const { view } = this;
      const doc = view.state.doc;
      const revision = Number(session.adapter.revision);
      if (revision !== this.#attemptedRevision) {
        this.#attemptedRevision = revision;
        this.#attempted.clear();
      }
      if (!view.inView || view.composing || doc.length !== session.adapter.text.text.length) return;
      const { blocks, projection } = session.adapter;
      const visible = view.visibleRanges;
      const live = view.contentDOM.classList.contains("jot-live-preview-content");
      const candidates = new Map<number, HighlightSource>();
      const slices: ProjectionSlice[] = [];
      const request = (key: string, slice: ProjectionSlice) => {
        if (this.#projectionInFlight || slices.length >= maximumRootRequests || this.#attempted.has(key)) return;
        if (this.#attempted.size >= rememberedRequests) this.#attempted.delete(this.#attempted.values().next().value!);
        this.#attempted.add(key);
        slices.push(slice);
      };
      for (const { from, to } of visible) {
        const visit = (node: RenderNode): void => {
          if (node.sourceRange.from >= to || node.sourceRange.to <= from) return;
          const source = highlightSource(node);
          if (source && source.from < to && source.to > from) {
            const offset = Math.max(from, source.from);
            const mathIsBeingEdited = node.kind === "math-block" && view.state.selection.ranges.some(selection =>
              selection.from < Number(node.sourceRange.to) && Number(node.sourceRange.from) <= selection.to);
            if (!live || node.kind !== "math-block" || (mathIsBeingEdited && sourceLineMounted(view, offset))) {
              candidates.set(source.from, source);
            }
          }
          if (node.content.type === "structured") for (const child of node.content.children) visit(child);
        };
        const first = blocks.blockAt(from), last = blocks.blockAt(to);
        if (first === undefined && last === undefined) continue;
        const start = first ?? last!, end = last ?? first!;
        for (let index = start; index <= end; index++) {
          const block = blocks.blocks[index]!;
          if (block.dirty) continue;
          const nested = block.kind === "list-item" || block.kind === "block-quote";
          if (!nested && block.kind !== "fenced-code" && block.kind !== "math-block") continue;
          const blockFrom = Number(block.sourceRange.from), blockTo = Number(block.sourceRange.to);
          // Reject oversized fences before reading any projected node or text.
          if (!nested && blockTo - blockFrom > maximumHighlightUnits + 256) continue;
          const root = projection.nodeAt("0", "syntax-children", index);
          if (root?.id === block.id && root.contentVersion === block.contentVersion) {
            visit(root);
            if (root.kind === "block-quote") {
              const startLine = doc.lineAt(Number(root.sourceRange.from)).number;
              const begin = Math.max(0, doc.lineAt(Math.max(from, Number(root.sourceRange.from))).number - startLine);
              const end = Math.min(begin + maximumQuoteRows, doc.lineAt(Math.min(to, Number(root.sourceRange.to))).number - startLine + 1);
              for (let row = begin; row < end; row++) {
                const line = projection.nodeAt(root.id, "quote-lines", row);
                if (line?.contentVersion === revision) visit(line);
              }
            }
          }
          // Live Preview already requests these projections. Source/split only
          // fill missing metadata for visible owners that can contain source.
          if (live || blockTo - blockFrom > maximumHighlightUnits) continue;
          if (nested && !/`{3}|~{3}|\$\$|\\\[/u.test(doc.sliceString(blockFrom, blockTo))) continue;
          if (!root || root.id !== block.id || root.contentVersion !== block.contentVersion ||
            (nested && root.content.type === "deferred")) {
            request(block.id, {
              parentId: "0", axis: "syntax-children",
              window: { type: "index", from: index, toExclusive: index + 1 },
              maxDepth: nested ? 4 : 0,
            });
          }
        }
      }
      // The adapter describes the confirmed revision, while the editable doc
      // can be ahead with pending input. Share its existing flattened snapshot.
      if ((candidates.size || slices.length) && sourceSnapshot(view) !== session.adapter.text.text) {
        for (const slice of slices) {
          const index = slice.window.type === "index" ? slice.window.from : -1;
          const block = blocks.blocks[index];
          if (block) this.#attempted.delete(block.id);
        }
        return;
      }
      if (slices.length) {
        this.#projectionInFlight = true;
        void session.project(slices).catch(() => {}).finally(() => {
          this.#projectionInFlight = false;
          this.#schedule();
        });
      }

      if (!candidates.size && !this.#document) return;
      const signature = candidates.size ? JSON.stringify([visible, [...candidates.values()]]) : "";
      if (!this.#controller.signal.aborted && doc === this.#document && signature === this.#signature) return;
      this.#controller.abort();
      this.#window.cancelAnimationFrame(this.#paintFrame);
      this.#paintFrame = 0;
      if (!candidates.size) {
        this.#document = undefined;
        this.#signature = "";
        if (view.state.field(highlightMarks).size) view.dispatch({ effects: applyHighlights.of(Decoration.none) });
        return;
      }
      this.#controller = new AbortController();
      this.#document = doc;
      this.#signature = signature;
      const { signal } = this.#controller;
      const results = new Map<HighlightSource, readonly SourceToken[]>();
      const paint = () => {
        if (this.#paintFrame || signal.aborted) return;
        this.#paintFrame = this.#window.requestAnimationFrame(() => {
          this.#paintFrame = 0;
          if (signal.aborted || view.state.doc !== doc || view.composing) return;
          const ranges: Range<Decoration>[] = [];
          for (const [block, tokens] of results) for (const { from, to } of view.visibleRanges) {
            if (from >= block.to || to <= block.from) continue;
            tokensInRange(tokens, Math.max(0, from - block.from), Math.min(to, block.to) - block.from,
              (start, end, kind) => ranges.push(Decoration.mark({ class: `jot-syntax-${kind}` })
                .range(block.from + start, block.from + end)));
          }
          const marks = Decoration.set(ranges, true);
          if (marks.size || view.state.field(highlightMarks).size) view.dispatch({ effects: applyHighlights.of(marks) });
        });
      };
      for (const block of candidates.values()) {
        void requestSourceTokens(block, doc.sliceString(block.from, block.to), signal, this.#window).then(tokens => {
          if (signal.aborted) return;
          if (tokens) results.set(block, tokens);
          paint();
        });
      }
    }
  })];
}

/** A replacement widget can still intersect CodeMirror's visible source range. */
function sourceLineMounted(view: EditorView, offset: number): boolean {
  const { node } = view.domAtPos(offset, 1);
  const line = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest(".cm-line");
  return line !== null && line !== undefined && view.posAtDOM(line, 0) === view.state.doc.lineAt(offset).from;
}
