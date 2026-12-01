import type { RenderNode } from "@jot-md/editor-protocol";
import { highlightSource, requestSourceTokens, tokensInRange, type SourceToken } from "./index.js";

const painted = new WeakMap<HTMLElement, { tokens: readonly SourceToken[]; offset: number; text: string }>();

export function paintSourceTokens(element: HTMLElement, text: string, tokens: readonly SourceToken[], offset: number): void {
  const previous = painted.get(element);
  if (previous?.tokens === tokens && previous.offset === offset && previous.text === text) return;
  // A late result must not invalidate the DOM range of a user's active selection.
  const selection = element.ownerDocument.getSelection();
  if (selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(element)) return;
  const fragment = element.ownerDocument.createDocumentFragment();
  let start = 0;
  tokensInRange(tokens, Math.max(0, offset), offset + text.length, (from, to, kind) => {
    fragment.append(text.slice(start, from - offset));
    const token = element.ownerDocument.createElement("span");
    token.className = `jot-syntax-${kind}`;
    token.textContent = text.slice(from - offset, to - offset);
    fragment.append(token);
    start = to - offset;
  });
  if (start > 0) {
    fragment.append(text.slice(start));
    element.replaceChildren(fragment);
  } else if (previous) element.textContent = text;
  painted.set(element, { tokens, offset, text });
}

export function clearSourceTokens(element: HTMLElement): void {
  if (painted.delete(element)) element.textContent = element.textContent;
}

const pending = new WeakMap<HTMLElement, AbortController>();

/** Used when a formula is shown as source in a read-only surface. */
export function highlightMathSource(element: HTMLElement, node: RenderNode, source: string): void {
  pending.get(element)?.abort();
  const block = highlightSource(node);
  if (!block) return;
  const controller = new AbortController();
  pending.set(element, controller);
  void requestSourceTokens(block, source, controller.signal, element.ownerDocument.defaultView).then(tokens => {
    if (!controller.signal.aborted && tokens && element.isConnected && element.textContent === source) {
      paintSourceTokens(element, source, tokens, 0);
    }
  });
}

export function cancelSourceHighlight(element: HTMLElement): void {
  pending.get(element)?.abort();
  pending.delete(element);
}
