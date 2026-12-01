import { StreamLanguage, type Language } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";

export const shellParser: Language["parser"] = StreamLanguage.define({
  ...shell,
  token(stream, state) {
    const start = stream.pos;
    // The legacy mode and CodeMirror declare the same stream API with separate private fields.
    const style = shell.token(stream as unknown as Parameters<typeof shell.token>[0], state);
    // The mode uses a static list of commands and stops flag names at a hyphen.
    // Extend its tokens for CLI excerpts like "pnpm install --frozen-lockfile".
    if (style === "attribute") stream.eatWhile(/[\w-]/u);
    if (style === null && /^\s*$/u.test(stream.string.slice(0, start)) &&
        /^[a-zA-Z0-9_./][\w./-]*$/u.test(stream.current())) return "builtin";
    return style;
  },
}).parser;
