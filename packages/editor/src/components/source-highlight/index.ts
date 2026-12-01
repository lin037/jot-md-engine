import type { RenderNode } from "@jot-md/editor-protocol";
import { numberAttribute, rangeAttribute, stringAttribute } from "../common/dom-renderer.js";
import { quotePrefix } from "../common/quote-prefix.js";

export type TokenKind = "keyword" | "string" | "number" | "comment" | "name" | "type" | "operator";
export interface SourceToken {
  readonly from: number;
  readonly to: number;
  readonly kind: TokenKind;
}

const plainTextLabels = new Set(["text", "txt", "plain", "plaintext", "none", "nohighlight"]);

// Cap a synchronous parse even when several blocks enter the viewport together.
export const maximumHighlightUnits = 8192;
const maximumTokens = 4096;
const cacheEntries = 48;
const maximumCachedTokens = 32_768;
let cachedTokens = 0;
const cache = new Map<string, readonly SourceToken[]>();
let parseTail = Promise.resolve();

export interface HighlightSource {
  readonly from: number;
  readonly to: number;
  readonly language: string;
  readonly quoteDepth: number;
}

export function highlightSource(node: RenderNode): HighlightSource | undefined {
  const language = node.kind === "math-block" ? "latex" : node.kind === "fenced-code"
    ? stringAttribute(node, "language")?.trim().toLowerCase() : undefined;
  if (!language || plainTextLabels.has(language)) return;
  const range = rangeAttribute(node, "contentRange");
  if (!range) return;
  const from = Number(range.from), to = Number(range.to);
  if (to <= from || to - from > maximumHighlightUnits) return;
  return { from, to, language, quoteDepth: numberAttribute(node, "quoteDepth") ?? 0 };
}

export function requestSourceTokens(block: HighlightSource, source: string, signal: AbortSignal,
  window: Window | null): Promise<readonly SourceToken[] | undefined> {
  if (signal.aborted || source.length !== block.to - block.from) return Promise.resolve(undefined);
  // Preserve every UTF-16 offset while keeping physical quote markers out of the grammar.
  const input = block.quoteDepth ? source.split("\n").map((line, index) => {
    const prefix = index > 0 ? quotePrefix(line, 0, block.quoteDepth) : undefined;
    return prefix ? " ".repeat(prefix.to) + line.slice(prefix.to) : line;
  }).join("\n") : source;
  const key = block.language + "\0" + input;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return Promise.resolve(cached);
  }

  const parser = block.language === "latex" || block.language === "tex"
    ? import("./latex.js").then(module => module.latex)
    : import("./language-catalog.js").then(module => module.languageTokenizer(block.language));
  return parser.then(tokenize => {
    if (!tokenize || signal.aborted) return undefined;
    const task = parseTail.then(async () => {
      if (signal.aborted) return undefined;
      const existing = cache.get(key);
      if (existing) return existing;
      // Yield through a paint, then run at most one uncached block on this turn.
      await new Promise<void>(resolve => {
        if (window && !window.document.hidden) window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
        else setTimeout(resolve, 0);
      });
      if (signal.aborted) return undefined;
      const parsed = tokenize(input);
      const tokens = parsed.length <= maximumTokens ? parsed : [];
      cache.set(key, tokens);
      cachedTokens += tokens.length;
      while (cache.size > cacheEntries || cachedTokens > maximumCachedTokens) {
        const oldest = cache.keys().next().value!;
        cachedTokens -= cache.get(oldest)!.length;
        cache.delete(oldest);
      }
      return tokens;
    });
    parseTail = task.then(() => {}, () => {});
    return task;
  }).catch(() => undefined); // Source stays readable if an optional grammar cannot load.
}

export function tokensInRange(tokens: readonly SourceToken[], from: number, to: number,
  visit: (from: number, to: number, kind: TokenKind) => void): void {
  let start = 0, end = tokens.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (tokens[middle]!.to <= from) start = middle + 1;
    else end = middle;
  }
  for (let index = start; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.from >= to) break;
    visit(Math.max(from, token.from), Math.min(to, token.to), token.kind);
  }
}
