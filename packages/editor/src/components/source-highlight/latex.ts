import type { SourceToken, TokenKind } from "./index.js";

// Escaped characters are consumed with their backslash before comment matching.
const tokenPattern = /\\(begin|end)(\{)([^{}\r\n]+)(\})|\\(?:[a-zA-Z]+|[^\r\n])|%[^\r\n]*|\d+(?:\.\d+)?|[{}^_&=+*-]/gu;

export function latex(source: string): readonly SourceToken[] {
  const tokens: SourceToken[] = [];
  for (const match of source.matchAll(tokenPattern)) {
    let from = match.index;
    const push = (text: string, kind: TokenKind) => {
      tokens.push({ from, to: from + text.length, kind });
      from += text.length;
    };
    if (match[1]) {
      push("\\" + match[1], "keyword");
      push(match[2]!, "operator");
      push(match[3]!, "type");
      push(match[4]!, "operator");
    } else {
      const text = match[0];
      push(text, text.startsWith("\\") ? "keyword" : text.startsWith("%") ? "comment" :
        /^\d/u.test(text) ? "number" : "operator");
    }
  }
  return tokens;
}
