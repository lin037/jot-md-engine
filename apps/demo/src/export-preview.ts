import { mountPrintReference } from "../../export-lab/html-reference.js";
import { groupExportFigures, projectDocument, type ExportNode, type ExportOptions } from "../../export-lab/project.js";
import { createKaTeXRenderer } from "../../../packages/editor/src/components/math/katex.js";
import { sanitizeUrl } from "../../../packages/editor/src/components/common/dom-renderer.js";
import { createMermaidPlugin } from "../../../packages/editor/src/plugins/mermaid.js";
import { adaptiveFlowcharts } from "./mermaid-loader.js";
import { demoMessages } from "./i18n.js";
import "katex/dist/katex.min.css";
import "./export-preview.css";

type LocaleSource = { readonly locale: string; subscribe(listener: () => void): () => void };
type ExportStatusState =
  | { kind: "reading" }
  | { kind: "updating" }
  | { kind: "failed" }
  | { kind: "preparing"; blocks: number }
  | { kind: "ready"; blocks: number; loaded: number; total: number; fallback: number };

const form = document.querySelector<HTMLFormElement>("#export-settings")!;
const status = document.querySelector<HTMLOutputElement>("#export-status")!;
const paper = document.querySelector<HTMLElement>("#export-paper")!;
const viewport = paper.parentElement!;
const save = document.querySelector<HTMLButtonElement>("#save-pdf")!;
const paperSizes = { A4: [210, 297], Letter: [215.9, 279.4], A5: [148, 210] } as const;
const presets = {
  standard: { fontSize: 11, lineSpacing: .55, headingScale: 1, margins: { top: 16, right: 18, bottom: 17, left: 18 } },
  compact: { fontSize: 10, lineSpacing: .35, headingScale: .95, margins: { top: 12, right: 13, bottom: 12, left: 13 } },
  large: { fontSize: 14, lineSpacing: .65, headingScale: 1, margins: { top: 18, right: 20, bottom: 18, left: 20 } },
} satisfies Record<string, Pick<ExportOptions, "fontSize" | "lineSpacing" | "headingScale" | "margins">>;
const sizeAdjustments = { small: -1, standard: 0, large: 2 };
const selection = (name: string) => (form.elements.namedItem(name) as HTMLSelectElement).value;
const math = createKaTeXRenderer();
const mermaid = createMermaidPlugin({ ...adaptiveFlowcharts, theme: "neutral" }).codeBlocks![0]!;
const resizer = new ResizeObserver(([entry]) => {
  const available = entry?.contentRect.width;
  const widthMm = Number.parseFloat(viewport.style.getPropertyValue("--export-paper-width"));
  if (available && widthMm > 0) {
    const widthPx = widthMm * 96 / 25.4;
    paper.style.setProperty("--export-preview-scale", String(Math.min(1, available / widthPx)));
  }
});
let settingsTimer: number | undefined;

export function startExport(
  readSource: () => string,
  images: ReadonlyMap<string, string>,
  signal: AbortSignal,
  i18n?: LocaleSource,
): () => void {
  let wantedSource = readSource();
  let refreshTimer: number | undefined;
  let current: { source: string; controller: AbortController; ready: Promise<boolean> } | undefined;
  let printing = false;
  let statusState: ExportStatusState = { kind: "reading" };
  const setStatus = (next: ExportStatusState) => {
    statusState = next;
    const messages = demoMessages(i18n?.locale ?? document.documentElement.lang);
    status.dataset["exportState"] = next.kind;
    switch (next.kind) {
      case "reading": status.value = messages.exportReading; break;
      case "updating": status.value = messages.exportUpdating; break;
      case "failed": status.value = messages.exportPreviewFailed; break;
      case "preparing": status.value = messages.exportPreparing(next.blocks); break;
      case "ready": status.value = messages.exportReady(next.blocks, next.loaded, next.total, next.fallback); break;
    }
  };
  const stopLocale = i18n?.subscribe(() => setStatus(statusState));
  setStatus({ kind: "reading" });
  save.disabled = true;
  resizer.observe(viewport);
  signal.addEventListener("abort", () => {
    stopLocale?.();
    current?.controller.abort();
    clearTimeout(refreshTimer);
    clearTimeout(settingsTimer);
    settingsTimer = undefined;
    save.disabled = true;
    delete status.dataset["exportState"];
    paper.replaceChildren();
    resizer.disconnect();
    document.head.querySelector("style[data-export-layout]")?.remove();
  }, { once: true });

  function renderLatest() {
    clearTimeout(refreshTimer);
    wantedSource = readSource();
    if (current?.source === wantedSource && !current.controller.signal.aborted) return current;
    current?.controller.abort();
    const controller = new AbortController();
    const rendered = renderSnapshot(wantedSource, new Map(images), controller.signal, setStatus).then(() => true, error => {
      if (!controller.signal.aborted) {
        save.disabled = true;
        setStatus({ kind: "failed" });
        console.error(error);
      }
      return false;
    });
    // Image decoding can outlive a cancelled preview.
    const cancelled = new Promise<boolean>(resolve => {
      controller.signal.addEventListener("abort", () => resolve(false), { once: true });
    });
    current = { source: wantedSource, controller, ready: Promise.race([rendered, cancelled]) };
    return current;
  }

  save.addEventListener("click", async () => {
    if (printing) return;
    printing = true;
    try {
      let job = renderLatest();
      for (;;) {
        const ready = await job.ready;
        if (signal.aborted) return;
        const latest = renderLatest();
        if (latest === job) {
          if (ready) {
            applySettings();
            window.print();
          }
          return;
        }
        job = latest;
      }
    } finally {
      printing = false;
    }
  }, { signal });

  renderLatest();
  return () => {
    const source = readSource();
    if (source === wantedSource) return;
    wantedSource = source;
    current?.controller.abort();
    setStatus({ kind: "updating" });
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(renderLatest, 240);
  };
}

async function renderSnapshot(
  source: string,
  images: ReadonlyMap<string, string>,
  signal: AbortSignal,
  setStatus: (state: ExportStatusState) => void,
): Promise<void> {
  const nodes = await projectDocument(source, new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
    AbortSignal.any([signal, AbortSignal.timeout(45_000)]));
  signal.throwIfAborted();

  const options = readSettings();
  const flow = groupExportFigures(nodes, options);
  setStatus({ kind: "preparing", blocks: flow.length });
  save.disabled = false;
  await mountPreview(flow, images, options, signal, setStatus);
}

function readSettings(): ExportOptions {
  const preset = presets[selection("preset") as keyof typeof presets] ?? presets.standard;
  const [width, height] = paperSizes[selection("paper") as keyof typeof paperSizes] ?? paperSizes.A4;
  const adjustment = sizeAdjustments[selection("fontSize") as keyof typeof sizeAdjustments] ?? 0;
  return {
    ...preset,
    width,
    height,
    fontSize: preset.fontSize + adjustment,
    font: selection("font") === "serif"
      ? ["Georgia", "Songti SC", "Noto Serif CJK SC"]
      : ["Arial", "PingFang SC", "Microsoft YaHei"],
    columns: selection("columns") === "double" ? 2 : 1, gutter: 8, imageScale: 1,
    pageBreakBefore: [], columnBreakBefore: [], spanBefore: [],
    longWidth: 1200, ppi: 144,
  };
}

function applySettings(): void {
  clearTimeout(settingsTimer);
  settingsTimer = undefined;
  const { width, height, margins, font, fontSize, lineSpacing, headingScale, columns } = readSettings();
  const inset = `${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm`;
  viewport.style.setProperty("--export-paper-width", `${width}mm`);
  viewport.style.setProperty("--export-paper-height", `${height}mm`);
  viewport.style.setProperty("--export-paper-ratio", `${width} / ${height}`);
  viewport.style.setProperty("--export-paper-inset", inset);
  paper.style.setProperty("--export-font-size", `${fontSize}pt`);
  paper.style.setProperty("--export-line-height", String(1 + lineSpacing));
  paper.style.setProperty("--export-heading-scale", String(headingScale));
  paper.style.setProperty("--export-columns", String(columns));
  paper.style.setProperty("--export-column-fill", columns === 1 ? "auto" : "balance");
  // WebKit needs a width to start fragmenting a single column on screen.
  paper.style.setProperty("--export-column-width", columns === 1 ? `${width - margins.left - margins.right}mm` : "auto");
  paper.style.setProperty("--export-media-height", `${(height - margins.top - margins.bottom) * .86}mm`);
  const fontFamily = font.map(name => JSON.stringify(name)).join(",") + ", sans-serif";
  for (const section of paper.querySelectorAll<HTMLElement>(".print")) section.style.fontFamily = fontFamily;
  // Keep the print sheet in sync with the screen without remounting document content.
  const layout = document.head.querySelector<HTMLStyleElement>("style[data-export-layout]");
  const pageRule = layout?.sheet?.cssRules[0];
  if (pageRule instanceof CSSPageRule) {
    pageRule.style.setProperty("size", `${width}mm ${height}mm`);
    pageRule.style.setProperty("margin", inset);
  }
}

form.addEventListener("submit", event => event.preventDefault());
form.addEventListener("change", () => {
  if (!paper.firstElementChild) return;
  clearTimeout(settingsTimer);
  settingsTimer = window.setTimeout(applySettings, 140);
});
async function mountPreview(
  flow: ExportNode[],
  images: ReadonlyMap<string, string>,
  options: ExportOptions,
  signal: AbortSignal,
  setStatus: (state: ExportStatusState) => void,
): Promise<void> {
  const pending: Promise<void>[] = [];
  const media = new Set<ExportNode>();
  const unavailable = new Set<ExportNode>();
  const renderedImages = new Map<ExportNode, HTMLImageElement>();
  const cacheScope = {};
  // Assemble off-document so the browser lays out the new snapshot only once it is complete.
  const snapshot = document.createElement("div");
  await mountPrintReference(flow, options, node => {
    const source = node.text ?? "";
    if (node.kind === "inline-math" || node.kind === "math-block") {
      return math(source, node.kind === "math-block", document) as HTMLElement;
    }
    if (node.kind === "image") {
      media.add(node);
      const url = images.get(node.url ?? "") ?? sanitizeUrl(node.url ?? "", true);
      if (!url) {
        unavailable.add(node);
        return;
      }
      const image = document.createElement("img");
      image.alt = node.label ?? "";
      image.src = url;
      if (node.width !== undefined) image.width = node.width;
      renderedImages.set(node, image);
      return image;
    }
    if (node.kind !== "fenced-code" || node.label?.toLowerCase() !== "mermaid") return;
    media.add(node);
    if (source.length > (mermaid.maxSourceLength ?? 0)) {
      unavailable.add(node);
      return;
    }
    const host = document.createElement("div");
    pending.push(Promise.resolve().then(() => mermaid.render({ source, language: "mermaid", document, element: host,
      signal, nodeId: String(node.line ?? pending.length), cacheScope })).then(result => {
      signal.throwIfAborted();
      const svg = (result as HTMLElement).querySelector("svg");
      if (svg === null) throw new Error("Mermaid did not produce a diagram");
      host.replaceChildren(svg);
    }).catch(() => {
      if (signal.aborted) return;
      unavailable.add(node);
      const fallback = document.createElement("pre");
      fallback.textContent = source;
      host.replaceChildren(fallback);
    }));
    return host;
  }, snapshot, signal);
  await Promise.all(pending);
  signal.throwIfAborted();
  for (const [node, image] of renderedImages) {
    if (image.naturalWidth === 0) unavailable.add(node);
  }
  paper.replaceChildren(...snapshot.childNodes);
  applySettings();
  await document.fonts.ready;
  signal.throwIfAborted();
  setStatus({
    kind: "ready",
    blocks: flow.length,
    loaded: media.size - unavailable.size,
    total: media.size,
    fallback: unavailable.size,
  });
}
