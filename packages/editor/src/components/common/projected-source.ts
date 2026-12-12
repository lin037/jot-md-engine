import type { RenderNode, TextRange } from "@jot-md/editor-protocol";
import { numberAttribute, rangeAttribute } from "./dom-renderer.js";
import { quotePrefix } from "./quote-prefix.js";

/** Read the logical content of a confirmed node from the matching revision. */
export function projectedSource(node: RenderNode, read: (range: TextRange) => string): string {
  const source = read(rangeAttribute(node, "contentRange") ?? node.sourceRange);
  const depth = numberAttribute(node, "quoteDepth") ?? 0;
  if (depth === 0 || !source.includes("\n")) return source;
  return source.split("\n").map((line, index) => {
    // The content range already excludes the prefix on its first physical line.
    if (index === 0) return line;
    const prefix = quotePrefix(line, 0, depth);
    return prefix?.depth === depth ? line.slice(prefix.to) : line;
  }).join("\n");
}
