import type { MarkdownEditor } from "../../../packages/editor/src/component/index.js";
import { demoMessages } from "./i18n.js";

const targets = [
  { selector: ".jot-md-heading", example: "color: #108a76;" },
  { selector: ".jot-md-paragraph", example: "color: #567ec1;" },
  { selector: ".jot-md-block-quote", example: "background-color: #def6f1;\ncolor: #102331;" },
  { selector: ".jot-code-line, .jot-source-line", example: "color: #388ac1;" },
  { selector: ".jot-table-cell", example: "border-color: #75bfb1;" },
  { selector: ".jot-table-toolbar__button", example: "color: #108a76;" },
] as const;
const visualProperties = new Set(["color", "background-color", "border-color", "outline-color", "text-decoration-color", "caret-color"]);

export function bindStyleLab(editorInstance: MarkdownEditor): () => void {
  const select = document.querySelector<HTMLSelectElement>("#css-target")!;
  const selector = document.querySelector<HTMLElement>("#css-selector")!;
  const editor = document.querySelector<HTMLTextAreaElement>("#css-declarations")!;
  const status = document.querySelector<HTMLElement>("#css-status")!;
  const style = document.createElement("style");
  document.head.append(style);
  const sheet = style.sheet!;
  const messages = () => demoMessages(editorInstance.i18n.locale);
  const rules = targets.map(({ selector }, index) => {
    select.add(new Option(messages().styleTargets[index], String(index)));
    const scoped = selector.split(",").map(part => `#editor-root ${part.trim()}`).join(", ");
    sheet.insertRule(`${scoped} {}`, index);
    return sheet.cssRules[index] as CSSStyleRule;
  });
  const drafts = targets.map(() => "");
  const invalid = targets.map(() => false);

  function syncLabels(): void {
    const names = messages().styleTargets;
    for (let index = 0; index < names.length; index++) {
      const option = select.options[index];
      if (option) option.textContent = names[index]!;
    }
    showStatus();
  }

  function render(): void {
    const index = select.selectedIndex;
    editor.value = drafts[index] ?? "";
    editor.placeholder = targets[index]!.example;
    selector.textContent = rules[index]!.selectorText;
    showStatus();
  }

  function showStatus(): void {
    const hasError = invalid[select.selectedIndex] ?? false;
    const text = messages();
    status.textContent = hasError
      ? text.styleCssInvalid
      : editor.value.trim() ? text.styleCssUpdated : text.styleCssDefault;
    status.toggleAttribute("data-error", hasError);
    editor.setAttribute("aria-invalid", String(hasError));
  }

  function apply(): void {
    const index = select.selectedIndex;
    drafts[index] = editor.value;
    const values = new Map<string, string>();
    for (const declaration of editor.value.split(";").map(part => part.trim()).filter(Boolean)) {
      const colon = declaration.indexOf(":");
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (colon < 0 || !visualProperties.has(property) || !CSS.supports(property, value)) {
        invalid[index] = true;
        showStatus();
        return;
      }
      values.set(property, value);
    }
    const rule = rules[index]!;
    rule.style.cssText = "";
    for (const [property, value] of values) rule.style.setProperty(property, value, "important");
    invalid[index] = false;
    showStatus();
  }

  select.addEventListener("change", render);
  editor.addEventListener("input", apply);
  document.querySelector("#css-example")!.addEventListener("click", () => {
    editor.value = targets[select.selectedIndex]!.example;
    apply();
  });
  document.querySelector("#css-reset")!.addEventListener("click", () => {
    editor.value = "";
    apply();
  });
  const stopLocale = editorInstance.i18n.subscribe(syncLabels);
  render();
  return () => {
    stopLocale();
    style.remove();
  };
}
