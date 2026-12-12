import { createKaTeXRenderer } from "../../packages/editor/src/components/math/katex.js";
import { createMermaidPlugin } from "../../packages/editor/src/plugins/mermaid.js";
import { loadMermaid } from "../demo/src/mermaid-loader.js";
import { groupExportFigures, type ExportNode, type ExportOptions } from "./project.js";
import "../demo/node_modules/katex/dist/katex.min.css";

export interface ExportAsset {
  name: string;
  width: number;
  height: number;
  data?: string;
  rect?: { x: number; y: number; width: number; height: number };
}

const mathRenderer = createKaTeXRenderer();
let formulaStage: HTMLElement | undefined;

export function removeFormulaStage(): void {
  formulaStage?.remove();
  formulaStage = undefined;
}

export async function prepareAssets(nodes: ExportNode[], localImages: Record<string, string>, options: ExportOptions) {
  const assets = new Map<string, ExportAsset>();
  const missing = new Set<string>();
  const controller = new AbortController();
  const { codeBlocks } = createMermaidPlugin({
    theme: "neutral", flowchartLayout: "elk",
    load: async () => {
      const { default: mermaid } = await loadMermaid();
      return {
        initialize(config) { mermaid.initialize({ ...config, htmlLabels: false }); },
        ...(mermaid.detectType ? { detectType: mermaid.detectType.bind(mermaid) } : {}),
        render: (id, source, container) => mermaid.render(id, source, container as HTMLElement | undefined),
      };
    },
  });
  const renderDiagram = codeBlocks![0]!.render;
  const scope = {};
  const stage = document.createElement("div");
  stage.style.cssText = "position:absolute;top:0;left:0;width:1200px;height:0;overflow:hidden;visibility:hidden";
  document.body.append(stage);
  formulaStage = document.createElement("div");
  // Absolute rows are captured individually at device scale.
  formulaStage.style.cssText = `position:absolute;inset:0 auto auto 0;display:grid;justify-items:start;gap:4px;padding:4px;font-size:${options.fontSize}pt`;
  document.body.append(formulaStage);
  const formulas: { asset: ExportAsset; el: HTMLElement }[] = [];

  async function visit(node: ExportNode) {
    const url = node.url ?? "";
    const source = node.text ?? "";
    const isFormula = node.kind === "inline-math" || node.kind === "math-block";
    const isDiagram = node.kind === "fenced-code" && node.label?.toLowerCase() === "mermaid";
    const key = node.kind === "image" ? `image:${url}` : `${isDiagram ? "mermaid" : node.kind}:${source}`;
    if (node.kind === "image" || isFormula || isDiagram) {
      let asset = assets.get(key);
      if (asset === undefined) {
        const id = assets.size + 1;
        try {
          if (node.kind === "image" && Object.hasOwn(localImages, url)) {
            const data = localImages[url]!;
            const image = new Image();
            image.src = data;
            await image.decode();
            const type = /^data:image\/([^;]+);/u.exec(data)?.[1];
            const ext = type === "svg+xml" ? "svg" : type === "jpeg" ? "jpg" : type;
            asset = { name: `asset-${id}.${ext}`, width: image.naturalWidth, height: image.naturalHeight, data };
          } else if (isDiagram) {
            const output = await renderDiagram({ source, language: "mermaid", document, element: stage,
              signal: controller.signal, nodeId: String(id), cacheScope: scope });
            const svg = (output as HTMLElement).querySelector("svg");
            if (!svg || svg.querySelector("foreignObject")) throw new Error("diagram is not a portable SVG");
            const { width, height } = svg.viewBox.baseVal;
            if (!(width > 0 && height > 0)) throw new Error("diagram has no drawable dimensions");
            svg.setAttribute("width", String(width));
            svg.setAttribute("height", String(height));
            svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            asset = { name: `asset-${id}.svg`, width, height, data: svg.outerHTML };
          } else if (isFormula) {
            const el = mathRenderer(source, node.kind === "math-block", document) as HTMLElement;
            if (el.dataset["jotMathError"] !== undefined) throw new Error("KaTeX rejected the formula");
            for (const display of el.querySelectorAll<HTMLElement>(".katex-display")) display.style.margin = "0";
            el.style.cssText = "display:block;width:max-content;padding:3px;color:#202b29;background:white";
            formulaStage!.append(el);
            asset = { name: `asset-${id}.png`, width: 0, height: 0 };
            formulas.push({ asset, el });
          }
        } catch {
          missing.add(isDiagram ? "Unrendered Mermaid diagram" : isFormula ? "Unrendered formula" : url);
        }
        if (asset) assets.set(key, asset);
      }
      if (asset) node.asset = asset.name;
      else if (node.kind === "image") missing.add(url || "(image without source)");
    }
    for (const child of node.children ?? []) await visit(child);
  }

  try {
    for (const node of nodes) await visit(node);
    await document.fonts.ready;
    for (const { asset, el } of formulas) {
      const box = el.getBoundingClientRect();
      const x = Math.floor(box.left + scrollX);
      const y = Math.floor(box.top + scrollY);
      const width = Math.ceil(box.right + scrollX) - x;
      const height = Math.ceil(box.bottom + scrollY) - y;
      Object.assign(asset, { width, height, rect: { x, y, width, height } });
    }
    return { nodes: groupExportFigures(nodes, options), assets: [...assets.values()], missing: [...missing] };
  } finally {
    stage.remove();
  }
}
