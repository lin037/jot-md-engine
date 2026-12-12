import { loadFont } from "./fonts.js";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { collectAssets } from "./pdf-artwork.js";
import type { ExportNode, ExportOptions } from "../../export-lab/project.js";
import { demoMessages } from "./i18n.js";
import { recordTiming } from "./export-timing.js";
import type { PdfInput, PdfResult } from "./pdf-worker.js";

GlobalWorkerOptions.workerSrc = pdfWorker;

async function generatePdf(input: PdfInput, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<PdfResult>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker.onerror = event => reject(new Error(event.message));
      worker.onmessage = ({ data }) => {
        if (data.bytes instanceof Uint8Array) resolve(data);
        else reject(new Error(data.error));
      };
      worker.postMessage(input, input.assets.map(asset => asset.bytes));
    });
  } finally {
    worker.terminate();
  }
}

// Retain at most one download while the export panel owns this snapshot.
const MAX_PROOF_BYTES = 8 * 1024 * 1024;
export interface PdfPreviewCache {
  widths(): readonly (readonly number[])[];
  last?: { key: string; file: Blob };
}

export async function showPdf(dialog: HTMLDialogElement, nodes: ExportNode[],
  artwork: ReadonlyMap<ExportNode, HTMLElement>, options: ExportOptions, fontKey: string, signal: AbortSignal,
  requested: number, draftReady: number, proof: PdfPreviewCache) {
  signal.throwIfAborted();
  const status = dialog.querySelector<HTMLOutputElement>("#pdf-status")!;
  const style = getComputedStyle(document.querySelector("#export-paper")!);
  const keys = ["ink", "heading", "link", "header", "line", "code", "stripe", "quote", "accent", "muted"];
  const colors = Object.fromEntries(keys.map(key => [key, style.getPropertyValue("--print-" + key).trim()]));
  const key = JSON.stringify([options, fontKey, colors, proof.widths()]);
  const fontStart = performance.now();
  let assetStart = fontStart, workerStart = fontStart, fonts = 0, typeset = 0;
  let bytes: Uint8Array<ArrayBuffer>;
  let file: Blob;
  if (proof.last?.key === key) {
    file = proof.last.file;
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    delete proof.last;
    const font = await loadFont(fontKey);
    signal.throwIfAborted();
    assetStart = performance.now();
    const serif = fontKey === "serif" || fontKey === "lora";
    const busy = status.value;
    let lastUpdate = -Infinity;
    const assets = await collectAssets(artwork, signal, done => {
      const now = performance.now();
      if (signal.aborted || now - lastUpdate < 100) return;
      lastUpdate = now;
      status.value = busy + " " + done + " / " + artwork.size;
    });
    signal.throwIfAborted();
    status.value = busy;
    workerStart = performance.now();
    ({ bytes, fonts, typeset } = await generatePdf({ nodes, options, assets, serif, font, colors }, signal));
    signal.throwIfAborted();
    // PDF.js transfers the buffer. Keep only the independent download for another preview.
    file = new Blob([bytes], { type: "application/pdf" });
  }
  signal.throwIfAborted();
  const readerStart = performance.now();
  const task = getDocument({ data: bytes, useWasm: false, enableXfa: false });
  const previous = dialog.querySelector<HTMLButtonElement>("#pdf-back")!;
  const next = dialog.querySelector<HTMLButtonElement>("#pdf-forward")!;
  const download = dialog.querySelector<HTMLAnchorElement>("#pdf-download")!;
  const canvas = dialog.querySelector("canvas")!;
  const jump = dialog.querySelector<HTMLInputElement>("#pdf-jump")!;
  const nav = dialog.querySelector<HTMLElement>("#pdf-nav")!;
  const counter = dialog.querySelector<HTMLOutputElement>("#pdf-position")!;
  signal.addEventListener("abort", () => {
    void task.destroy();
    if (download.href) URL.revokeObjectURL(download.href);
    download.removeAttribute("href");
    download.hidden = canvas.hidden = previous.disabled = next.disabled = true;
    canvas.width = canvas.height = 0;
    nav.hidden = true;
    counter.value = "";
  }, { once: true });
  const pdf = await task.promise;
  let current = 1;
  async function render(index: number) {
    jump.disabled = previous.disabled = next.disabled = true;
    const page = await pdf.getPage(index);
    signal.throwIfAborted();
    const scale = Math.min(devicePixelRatio * dialog.clientWidth, 1800) / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, intent: "print" }).promise;
    page.cleanup();
    signal.throwIfAborted();
    current = index;
    jump.valueAsNumber = index;
    jump.disabled = false;
    previous.disabled = index === 1;
    next.disabled = index === pdf.numPages;
    canvas.parentElement!.scrollTop = 0;
  }
  await render(1);
  if (file.size <= MAX_PROOF_BYTES) proof.last = { key, file };
  status.value = "";
  jump.max = counter.value = String(pdf.numPages);
  nav.hidden = false;
  canvas.hidden = false;
  download.href = URL.createObjectURL(file);
  download.hidden = false;
  const workerSetup = Math.max(0, readerStart - workerStart - fonts - typeset);
  recordTiming("pdf", requested, {
    draftWait: draftReady - requested,
    setup: fontStart - draftReady + workerSetup,
    artwork: workerStart - assetStart,
    fonts: assetStart - fontStart + fonts,
    typeset,
    firstPage: performance.now() - readerStart,
  });
  function navigate(index: number) {
    void render(index).catch(error => {
      if (signal.aborted) return;
      canvas.hidden = true;
      status.value = demoMessages(document.documentElement.lang).pdfFailed;
      console.error(error);
    });
  }
  jump.addEventListener("change", () => {
    const page = jump.valueAsNumber;
    if (!Number.isInteger(page) || page < 1 || page > pdf.numPages) jump.valueAsNumber = current;
    else if (page !== current) navigate(page);
  }, { signal });
  jump.addEventListener("keydown", event => {
    if (event.key === "Enter") jump.blur();
  }, { signal });
  previous.addEventListener("click", () => navigate(current - 1), { signal });
  next.addEventListener("click", () => navigate(current + 1), { signal });
}
