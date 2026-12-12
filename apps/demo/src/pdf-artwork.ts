import katexCSS from "katex/dist/katex.min.css?raw";
import { getFontEmbedCSS, toBlob } from "html-to-image";
import type { ExportNode } from "../../export-lab/project.js";
import type { PdfInput } from "./pdf-worker.js";

type Formula = { node: ExportNode; element: HTMLElement; width: number; height: number };

function encode(canvas: HTMLCanvasElement) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve)).then(blobBytes);
}

async function blobBytes(blob: Blob | null) {
  if (!blob) throw new Error("Could not encode PDF artwork");
  return blob.arrayBuffer();
}

// Rasterize a bounded strip of formulas at once. Each SVG would otherwise embed the same fonts.
async function captureStrip(batch: Formula[], fontEmbedCSS: string, signal: AbortSignal,
  add: (node: ExportNode, width: number, height: number, bytes: ArrayBuffer) => void) {
  const strip = document.createElement("div");
  const css = document.createElement("style");
  // Reuse KaTeX's rules directly instead of computing every property of every glyph.
  css.textContent = katexCSS.replace(/@font-face\s*\{[^}]*\}/gu, "") + fontEmbedCSS;

  for (const item of batch) {
    const copy = item.element.cloneNode(true) as HTMLElement;
    const style = getComputedStyle(item.element);
    copy.style.cssText = "display:block;width:max-content;white-space:nowrap;margin:0";
    copy.style.fontSize = style.fontSize;
    copy.style.color = style.color;
    strip.append(copy);
  }
  // The draft can wrap inline math at a column edge. Measure intrinsic sizes in one layout.
  strip.style.cssText = "position:fixed;contain:layout style;left:-100000px;top:0;pointer-events:none";
  document.body.append(strip);
  batch.forEach((item, i) => {
    const el = strip.children[i]!;
    item.width = Math.ceil(el.getBoundingClientRect().width) + 4;
    item.height = Math.ceil(el.getBoundingClientRect().height) + 2;
  });
  strip.remove();
  strip.removeAttribute("style");
  batch.forEach((item, i) => {
    const el = strip.children[i] as HTMLElement;
    el.style.width = "max-content";
    el.style.height = item.height + "px";
  });
  // SVG font metrics can differ from the live WebView. Leave space for overhangs,
  // then trim the extra transparent pixels before placing an inline formula.
  const width = Math.ceil(Math.max(...batch.map(item => item.width)) * 1.25) + 16;
  const height = batch.reduce((sum, item) => sum + item.height, 0);
  const pixelRatio = Math.min(3, 4096 / Math.max(width, height));
  strip.prepend(css);
  const xml = new XMLSerializer().serializeToString(strip);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
  const source = new Image();
  source.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await source.decode();
  const sheet = document.createElement("canvas");
  sheet.width = Math.ceil(width * pixelRatio);
  sheet.height = Math.ceil(height * pixelRatio);
  const painter = sheet.getContext("2d", { willReadFrequently: true })!;
  painter.drawImage(source, 0, 0, sheet.width, sheet.height);
  const pixels = painter.getImageData(0, 0, sheet.width, sheet.height).data;
  const canvas = document.createElement("canvas");
  let y = 0;
  const images = batch.map(item => {
    signal.throwIfAborted();
    const top = Math.round(y * sheet.height / height);
    y += item.height;
    const bottom = Math.round(y * sheet.height / height);
    let right = Math.ceil(item.width * pixelRatio);
    for (let row = top; row < bottom; row++) {
      for (let x = sheet.width - 1; x >= right; x--) {
        if (pixels[(row * sheet.width + x) * 4 + 3]) { right = x + 2; break; }
      }
    }
    canvas.width = Math.min(right, sheet.width);
    canvas.height = Math.max(1, bottom - top);
    item.width = canvas.width / pixelRatio;
    canvas.getContext("2d")!.drawImage(sheet, 0, -top);
    return encode(canvas);
  });
  // Read back the bounded strip concurrently, assigning stable asset IDs in source order.
  const buffers = await Promise.all(images);
  signal.throwIfAborted();
  batch.forEach((item, i) => add(item.node, item.width, item.height, buffers[i]!));
}

// Only figures and formulas are rasterized. Body text, links and tables remain native PDF content.
export async function collectAssets(artwork: ReadonlyMap<ExportNode, HTMLElement>, signal: AbortSignal, progress: (done: number) => void) {
  const assets: PdfInput["assets"] = [];
  let completed = 0;
  let fontEmbedCSS: string | undefined;
  function add(node: ExportNode, width: number, height: number, bytes: ArrayBuffer) {
    signal.throwIfAborted();
    node.asset = `asset-${assets.length}.png`;
    assets.push({ name: node.asset, width, height, bytes });
    progress(++completed);
  }
  let batch: Formula[] = [];
  let stripHeight = 0;
  const images = new Map<string, string>();
  for (const [node, element] of artwork) {
    signal.throwIfAborted();
    let width: number, height: number, bytes: ArrayBuffer;
    if (element instanceof HTMLImageElement) {
      const existing = images.get(element.src);
      if (existing) { node.asset = existing; progress(++completed); continue; }
      width = element.naturalWidth;
      height = element.naturalHeight;
      if (!width || !height) continue;
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 4096 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d")!.drawImage(element, 0, 0, canvas.width, canvas.height);
      bytes = await encode(canvas);
    } else {
      const target = element.querySelector<HTMLElement>(".katex") ?? element;
      // Inline math can overhang its layout box by a few pixels.
      width = target.offsetWidth;
      height = target.offsetHeight;
      if (!width || !height) throw new Error("Artwork has no dimensions");
      fontEmbedCSS ??= await getFontEmbedCSS(element, { preferredFontFormat: "woff2" });
      if (target.matches(".katex")) {
        if (batch.length && (stripHeight + height > 1024 || batch.length >= 24)) {
          await captureStrip(batch, fontEmbedCSS, signal, add);
          stripHeight = 0;
          batch = [];
        }
        batch.push({ node, element: target, width, height });
        stripHeight += height;
        continue;
      }
      bytes = await toBlob(target, {
        width, height, fontEmbedCSS, pixelRatio: Math.min(3, 4096 / Math.max(width, height)),
        style: { display: "block", margin: "0" },
      }).then(blobBytes);
    }
    add(node, width, height, bytes);
    if (element instanceof HTMLImageElement) images.set(element.src, node.asset!);
  }
  if (batch.length) await captureStrip(batch, fontEmbedCSS!, signal, add);
  return assets;
}
