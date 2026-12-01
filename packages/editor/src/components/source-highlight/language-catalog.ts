import { languages } from "@codemirror/language-data";
import type { LanguageDescription } from "@codemirror/language";
import { lezerTokens } from "./lezer.js";

const byName = new Map<string, LanguageDescription>();
for (const language of languages) {
  for (const alias of language.alias) byName.set(alias.toLowerCase(), language);
}
for (const language of languages) {
  for (const extension of language.extensions) {
    const label = extension.toLowerCase();
    if (!byName.has(label)) byName.set(label, language);
  }
}
const parsers = new Map<LanguageDescription, Promise<ReturnType<typeof lezerTokens>>>();

export function languageTokenizer(label: string) {
  const language = byName.get(label);
  if (!language) return;
  let parser = parsers.get(language);
  if (!parser) {
    const load = language.name === "Shell"
      ? import("./shell.js").then(module => module.shellParser)
      : language.load().then(support => support.language.parser);
    parser = load.then(lezerTokens).catch((error: unknown) => {
      parsers.delete(language);
      throw error;
    });
    parsers.set(language, parser);
  }
  return parser;
}
