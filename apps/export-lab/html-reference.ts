import type { ExportNode, ExportOptions } from "./project.js";

export async function mountPrintReference(
  nodes: ExportNode[],
  options: ExportOptions,
  renderAsset: (node: ExportNode) => HTMLElement | undefined,
  host = document.body,
  signal?: AbortSignal,
  onTable?: (node: ExportNode, table: HTMLTableElement) => void,
): Promise<void> {
  host.replaceChildren();
  const style = document.head.querySelector<HTMLStyleElement>("style[data-export-layout]") ?? document.createElement("style");
  style.dataset["exportLayout"] = "";
  const m = options.margins;
  style.textContent = `
    @page { size: ${options.width}mm ${options.height}mm; margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; }
    ${host === document.body ? "body { margin: 0; color: #202b29; background: white; }" : ""}
    .print { column-count: ${options.columns}; column-gap: ${options.gutter}mm; column-fill: auto; }
    .print, .print table { font-size: ${options.fontSize}pt; line-height: ${1 + options.lineSpacing}; }
    .print p { margin: 0 0 .9em; widows: 2; orphans: 2; overflow-wrap: anywhere; }
    .print :is(h1, h2, h3, h4, h5, h6) { color: #1e4a45; margin: 0 0 .5em; break-after: avoid; }
    .print h1 { font-size: ${1.72 * options.headingScale}em; }
    .print h2 { font-size: ${1.35 * options.headingScale}em; }
    .print table { border-collapse: collapse; width: 100%; margin-bottom: .9em; }
    .print :is(td, th) { border: .35pt solid #c3d2cb; padding: 4pt; overflow-wrap: anywhere; }
    .print th { background: #e5eeea; text-align: left; }
    .print tr { break-inside: avoid; }
    .print blockquote { margin: 0 0 .9em; border-left: 1.5pt solid #7a9d92; padding: 3pt 8pt; }
    .print .list-item { margin-bottom: .4em; }
    .print .list-item p { display: inline; }
    .print pre { white-space: pre-wrap; overflow-wrap: anywhere; background: #edf2ef; padding: 7pt; }
    .print img { max-width: 100%; height: auto; max-height: ${(options.height - m.top - m.bottom) * .86}mm; object-fit: contain; }
    .print figure { margin: .9em 0; break-inside: avoid; text-align: center; }
    .print figcaption { margin-top: .4em; font-size: .88em; overflow-wrap: anywhere; }
    .print figure svg { max-width: 100%; max-height: ${(options.height - m.top - m.bottom) * .86}mm; height: auto; }
    .print .jot-katex-display { overflow-wrap: anywhere; }
    .print .span { column-span: all; }
    .print + .print { break-before: page; }
    .print .break-column { break-before: column; }
  `;
  document.head.append(style);
  function section() {
    const element = document.createElement("div");
    element.className = "print";
    element.style.fontFamily = options.font.map(font => JSON.stringify(font)).join(",") + ", sans-serif";
    host.append(element);
    return element;
  }
  const tables: Iterable<void>[] = [];
  function mount(node: ExportNode): Node {
    if (node.kind === "text" || node.kind === "escaped-text") return document.createTextNode(node.text ?? "");
    if (node.kind === "soft-break") return document.createTextNode(" ");
    if (node.kind === "task-marker") return document.createTextNode(node.label ?? "");
    const kids = node.children ?? [];
    if (node.kind === "table") {
      const table = document.createElement("table");
      onTable?.(node, table);
      const header = table.createTHead();
      const body = table.createTBody();
      function* rows() {
        for (const row of kids) {
          const tr = (row.header ? header : body).insertRow();
          for (const [index, column] of (row.children ?? []).entries()) {
            const cell = document.createElement(row.header ? "th" : "td");
            cell.style.textAlign = node.align?.[index] ?? "left";
            cell.append(...(column.children ?? []).map(mount));
            tr.append(cell);
          }
          yield;
        }
      }
      if (signal) tables.push(rows());
      else for (const _ of rows()) { /* The CLI assembles the complete capture in one call. */ }
      return table;
    }
    if (node.kind === "figure") {
      const [media, caption] = kids;
      const figure = document.createElement("figure");
      if (media) figure.append(renderAsset(media) ?? mount(media));
      if (caption) {
        const label = document.createElement("figcaption");
        label.append(...(caption.children ?? []).map(mount));
        figure.append(label);
      }
      return figure;
    }
    const asset = renderAsset(node);
    if (asset !== undefined) {
      if (node.kind === "image" || node.kind === "inline-math") return asset;
      const figure = document.createElement("figure");
      figure.append(asset);
      return figure;
    }
    const tags: Record<string, string> = {
      paragraph: "p", "block-quote": "blockquote", "inline-break": "br", "hard-break": "br",
      strong: "strong", emphasis: "em", strikethrough: "del", "inline-code": "code", "fenced-code": "pre",
      "math-block": "pre", "thematic-break": "hr", "list-item": "div", link: "a",
    };
    const el = document.createElement(node.kind === "heading" ? `h${node.level}` : tags[node.kind] ?? "span");
    if (node.kind === "image") el.textContent = `[${node.label}]`;
    else if (node.kind === "link" && node.url) el.setAttribute("href", node.url);
    else if (node.kind === "list-item") {
      el.className = "list-item";
      el.style.paddingInlineStart = `${Math.min(node.level ?? 0, 8) * .9}em`;
      el.append(`${node.label} `);
    }
    if (node.text) el.append(node.text);
    el.append(...kids.map(mount));
    return el;
  }
  let print = section();
  let sliceStarted = performance.now();
  async function yieldToBrowser() {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    sliceStarted = performance.now();
  }
  for (const node of nodes) {
    signal?.throwIfAborted();
    if (signal && performance.now() - sliceStarted > 8) {
      await yieldToBrowser();
    }
    const el = mount(node);
    if (el instanceof HTMLElement && node.line !== undefined) {
      if (options.pageBreakBefore.includes(node.line) && print.childNodes.length > 0) print = section();
      else if (!options.spanBefore.includes(node.line) && options.columnBreakBefore.includes(node.line)) el.classList.add("break-column");
      if (options.spanBefore.includes(node.line)) el.classList.add("span");
    }
    print.append(el);
  }
  for (const rows of tables) {
    for (const _ of rows) {
      if (performance.now() - sliceStarted > 8) await yieldToBrowser();
    }
  }
  await document.fonts.ready;
  await Promise.allSettled([...host.querySelectorAll("img")].map(image => image.decode()));
  signal?.throwIfAborted();
}
