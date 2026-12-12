import { domTextRange, readDomSourceRange } from "../../components/common/dom-position.js";
import type { SearchMatchRange } from "../shared/search-engine.js";

const highlightName = "jot-preview-search-current";
const marker = "data-jot-preview-search-current";

export function previewSearchTarget(root: HTMLElement, match: SearchMatchRange, source: string): {
  readonly element: HTMLElement;
  readonly range?: Range;
} | undefined {
  let fallback: { readonly element: HTMLElement; readonly span: number } | undefined;
  for (const element of root.querySelectorAll<HTMLElement>("[data-jot-source-from][data-jot-source-to]")) {
    const anchor = readDomSourceRange(element);
    if (!anchor || match.from < anchor.from || match.from > anchor.to ||
        (match.from === anchor.to && match.from !== match.to) || element.closest("[hidden], [aria-hidden=true]")) continue;
    const span = anchor.to - anchor.from;
    if (fallback === undefined || span < fallback.span || (span === fallback.span && fallback.element.contains(element))) {
      fallback = { element, span };
    }
    if (match.to <= match.from || element.querySelector("[data-jot-source-from]")) continue;
    const rawFrom = element.getAttribute("data-jot-source-content-from");
    const rawTo = element.getAttribute("data-jot-source-content-to");
    const from = rawFrom === null ? anchor.from : Number(rawFrom);
    const to = rawTo === null ? anchor.to : Number(rawTo);
    const text = source.slice(from, to);
    const textElement = element.dataset["jotMode"] === "pretext"
      ? element.querySelector<HTMLElement>('[data-jot-pretext-role="preview"]') ?? element : element;
    if (from < anchor.from || from > match.from || to < match.to || to > anchor.to ||
        (textElement.textContent !== text && textElement.textContent !== text.replace(/\n$/u, ""))) continue;
    const range = domTextRange(textElement, match.from - from, match.to - from);
    if (range) return { element, range };
  }
  return fallback;
}

export function paintPreviewSearchMatch(element: HTMLElement, range?: Range): () => void {
  const environment = element.ownerDocument.defaultView as (Window & { CSS?: typeof CSS; Highlight?: typeof Highlight }) | null;
  const highlights = environment?.CSS?.highlights;
  const HighlightType = environment?.Highlight;
  if (range && highlights && HighlightType) {
    const highlight = highlights.get(highlightName) ?? new HighlightType();
    highlight.add(range);
    highlights.set(highlightName, highlight);
    return () => {
      highlight.delete(range);
      if (highlight.size === 0) highlights.delete(highlightName);
    };
  }
  element.setAttribute(marker, "");
  return () => element.removeAttribute(marker);
}
