import { highlightTree, tags, tagHighlighter } from "@lezer/highlight";
import type { SourceToken, TokenKind } from "./index.js";

const highlighter = tagHighlighter([
  { tag: [tags.keyword, tags.bool, tags.null, tags.atom, tags.meta, tags.deleted], class: "keyword" },
  { tag: [tags.string, tags.regexp, tags.escape, tags.inserted], class: "string" },
  { tag: tags.number, class: "number" },
  { tag: tags.comment, class: "comment" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], class: "type" },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName,
    tags.function(tags.variableName), tags.standard(tags.variableName), tags.definition(tags.variableName)], class: "name" },
  { tag: tags.operator, class: "operator" },
]);

export function lezerTokens(parser: { parse(source: string): Parameters<typeof highlightTree>[0] }): (source: string) => readonly SourceToken[] {
  return source => {
    const tokens: SourceToken[] = [];
    highlightTree(parser.parse(source), highlighter, (from, to, classes) => {
      tokens.push({ from, to, kind: classes.split(" ", 1)[0] as TokenKind });
    });
    return tokens;
  };
}
