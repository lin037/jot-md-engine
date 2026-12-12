import papers from "./papers.json" with { type: "json" };
import { execFile, spawn } from "node:child_process";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { createServer } from "vite";
import { connectCdp, findChrome, stopProcess, waitForChromePage, waitForEvaluation } from "../../scripts/browser/support/browser-test-utils.mjs";

const execute = promisify(execFile);
const directory = dirname(fileURLToPath(import.meta.url));
const repository = resolve(directory, "../..");
const mime = new Map([[".svg", "svg+xml"], [".png", "png"], [".jpg", "jpeg"], [".jpeg", "jpeg"],
  [".webp", "webp"]]);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    config: { type: "string" },
    formats: { type: "string", default: "pdf,pages,long" },
    typst: { type: "string", default: process.env.JOT_TYPST_BIN ?? "typst" },
    "compare-html": { type: "boolean" },
  },
});
if (positionals.length !== 1 || values.out === undefined) {
  throw new Error("Usage: node apps/export-lab/export.mjs <document.md> --out <new-directory> [--config <settings.json>] [--formats pdf,pages,long] [--compare-html]");
}
const sourcePath = await realpath(positionals[0]);
const output = resolve(values.out);
if (await access(output).then(() => true, error => { if (error.code !== "ENOENT") throw error; return false; })) {
  throw new Error(`The output directory already exists: ${output}`);
}
const formats = new Set(values.formats.split(","));
if ([...formats].some(format => !["pdf", "pages", "long"].includes(format))) throw new Error("Unknown export format");
const source = await readFile(sourcePath, "utf8");
const input = values.config === undefined ? {} : JSON.parse(await readFile(values.config, "utf8"));
const options = settings(input);
const typst = await execute(values.typst, ["--version"]);
const installedFonts = new Set((await execute(values.typst, ["fonts"])).stdout.trim().split(/\r?\n/u));
const missingFonts = options.font.filter(font => !installedFonts.has(font));
options.font = options.font.filter(font => installedFonts.has(font));
if (options.font.length === 0) throw new Error("None of the requested fonts are available to Typst");
await access(resolve(repository, "apps/demo/src/generated/editor_wasm.js")).catch(() => {
  throw new Error("Build the demo Worker first with pnpm run build:protocol and pnpm run wasm:demo");
});

const scratch = await mkdtemp(resolve(tmpdir(), "jot-document-export-"));
const delivered = [];
let browser, server, client;
const report = { typst: typst.stdout.trim(), bytes: Buffer.byteLength(source), settings: options, timingsMs: {} };
async function timed(name, task) {
  const began = performance.now();
  try { return await task(); }
  finally { report.timingsMs[name] = Math.round((performance.now() - began) * 10) / 10; }
}
async function compile(file, args, metric, continuous = false) {
  await timed(metric, () => execute(values.typst, [
    "compile", "--root", scratch, ...(continuous ? ["--input", "flow=continuous"] : []),
    ...args, resolve(scratch, "layout.typ"), resolve(scratch, file),
  ], { timeout: 120_000 }));
}

try {
  await timed("browserSetup", async () => {
    server = await createServer({
      configFile: resolve(repository, "apps/demo/vite.config.mjs"),
      server: { port: 0 }, logLevel: "error",
    });
    await server.listen();
    const port = server.httpServer.address().port;
    const url = `http://127.0.0.1:${port}/@fs${resolve(repository, "scripts/browser/support/editor-browser-fixture.html")}`;
    browser = spawn(process.env.CHROME_BIN ?? findChrome(), [
      "--headless=new", "--no-first-run", "--disable-background-networking", "--remote-debugging-port=0",
      `--user-data-dir=${scratch}/chrome`, url,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    client = await connectCdp(await waitForChromePage(browser, `${scratch}/chrome`, 0, url));
    await waitForEvaluation(client, "document.title === 'Jot native component integration fixture'", 15_000);
    await client.command("Emulation.setDeviceMetricsOverride", {
      width: 1280, height: 900, deviceScaleFactor: 2, mobile: false,
    });
  });
  const importAt = file => JSON.stringify("/@fs" + resolve(directory, file));
  const nodes = await timed("projection", () => client.evaluate(`
    import(${importAt("project.ts")}).then(({projectDocument}) => projectDocument(${JSON.stringify(source)}, new Worker("/src/worker.ts", {type: "module"})))
  `));
  const rootLines = new Set(nodes.map(node => node.line));
  for (const key of ["pageBreakBefore", "columnBreakBefore", "spanBefore"]) {
    for (const line of options[key]) {
      if (!rootLines.has(line)) throw new Error(`${key} references line ${line}, which is not the start of a Markdown block`);
    }
  }
  const prepared = await timed("assets", async () => {
    const images = await localImages(nodes, dirname(sourcePath));
    return client.evaluate(`
      import(${importAt("assets.ts")}).then(({prepareAssets}) => prepareAssets(
        ${JSON.stringify(nodes)}, ${JSON.stringify(images)}, ${JSON.stringify(options)}
      ))
    `);
  });
  report.blocks = nodes.length;
  report.assets = prepared.assets.length;
  report.warnings = [...prepared.missing];
  if (input.font !== undefined && missingFonts.length > 0) {
    report.warnings.push(`Fonts unavailable: ${missingFonts.join(", ")}`);
  }
  const assetData = {};
  const assetInfo = {};
  await timed("assetFiles", async () => {
    for (const { name, data, rect, width, height } of prepared.assets) {
      let bytes;
      if (rect) {
        const capture = await client.command("Page.captureScreenshot", {
          format: "png", clip: { ...rect, scale: 1 }, captureBeyondViewport: true,
        });
        bytes = Buffer.from(capture.data, "base64");
      } else if (data.startsWith("data:")) {
        bytes = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
      } else {
        bytes = Buffer.from(data, "utf8");
      }
      await writeFile(resolve(scratch, name), bytes);
      assetInfo[name] = { name, width, height };
      if (values["compare-html"]) {
        const type = mime.get(extname(name));
        assetData[name] = { data: `data:image/${type};base64,${bytes.toString("base64")}`, width };
      }
    }
  });
  if (values["compare-html"]) {
    await timed("htmlLayout", () => client.evaluate(`
      import(${importAt("assets.ts")}).then(({removeFormulaStage}) => removeFormulaStage()).then(() => import(${importAt("html-reference.ts")})).then(({mountPrintReference}) => {
        const assets = ${JSON.stringify(assetData)};
        return mountPrintReference(
        ${JSON.stringify(prepared.nodes)}, ${JSON.stringify(options)}, node => {
          const asset = assets[node.asset];
          if (!asset) return;
          const img = document.createElement("img");
          img.src = asset.data;
          img.alt = node.kind === "image" ? node.label : "";
          img.width = node.kind === "image" ? (node.width ?? asset.width) * ${options.imageScale} : asset.width;
          if (node.kind === "inline-math") img.style.verticalAlign = "-.22em";
          return img;
        }
      ); })
    `));
    const pdf = await timed("htmlPdf", () => client.command("Page.printToPDF", {
      printBackground: true, preferCSSPageSize: true, generateDocumentOutline: true, generateTaggedPDF: true,
    }));
    await writeFile(resolve(scratch, "chromium-reference.pdf"), Buffer.from(pdf.data, "base64"));
    delivered.push("chromium-reference.pdf");
  }

  await copyFile(resolve(directory, "layout.typ"), resolve(scratch, "layout.typ"));
  await writeFile(resolve(scratch, "document.json"), JSON.stringify({ nodes: prepared.nodes, assets: assetInfo, options }));
  if (formats.has("pdf") || formats.has("pages")) {
    await compile("preview.png", ["--pages", "1", "--ppi", String(options.ppi)], "firstPagePreview");
    delivered.push("preview.png");
  }
  if (formats.has("pdf")) {
    await compile("document.pdf", [], "pdf");
    delivered.push("document.pdf");
  }
  if (formats.has("pages")) {
    await compile("page-{0p}.png", ["--ppi", String(options.ppi)], "pageImages");
    delivered.push(...(await readdir(scratch)).filter(name => /^page-\d+\.png$/u.test(name)).sort());
  }
  if (formats.has("long")) {
    // Measure the continuous page before allocating a raster buffer.
    await compile("measure.svg", ["--pages", "1"], "longImageMeasure", true);
    const svg = await readFile(resolve(scratch, "measure.svg"), "utf8");
    const dimensions = /viewBox="0 0 ([\d.]+) ([\d.]+)"/u.exec(svg.slice(0, 1024));
    if (!dimensions) throw new Error("Cannot read the continuous page bounds");
    const height = Math.ceil(Number(dimensions[2]) * options.ppi / 72);
    report.longImageHeight = height;
    if (height > 32_000 || options.longWidth * height > 40_000_000) {
      const message = `Continuous image exceeds the raster budget (${options.longWidth}×${height}px). Export PDF or per-page images, or reduce the image dimensions.`;
      if (delivered.length === 0) throw new Error(message);
      report.warnings.push(message);
    } else {
      await compile("long.png", ["--ppi", String(options.ppi)], "longImage", true);
      delivered.push("long.png");
    }
  }
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output);
  for (const file of delivered) await copyFile(resolve(scratch, file), resolve(output, file));
  await writeFile(resolve(output, "report.json"), JSON.stringify({ ...report, files: delivered }, null, 2) + "\n");
  console.log(JSON.stringify({ ...report, output, files: delivered }, null, 2));
} finally {
  client?.socket.close();
  await stopProcess(browser);
  await server?.close();
  await rm(scratch, { recursive: true, force: true });
}

function settings(input) {
  const paper = input.paper ?? "A4";
  const size = typeof paper === "string" && Object.hasOwn(papers, paper) ? papers[paper] : paper;
  if (!Array.isArray(size) || size.length !== 2) throw new Error(`paper must be ${Object.keys(papers).join(", ")} or [widthMm, heightMm]`);
  const number = (value, min, max, name) => {
    if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid ${name}: expected ${min}–${max}`);
    return value;
  };
  const integer = (value, min, max, name) => {
    if (!Number.isInteger(value)) throw new Error(`Invalid ${name}: expected an integer`);
    return number(value, min, max, name);
  };
  const orientation = input.orientation ?? "portrait";
  if (orientation !== "portrait" && orientation !== "landscape") throw new Error("Invalid orientation");
  let [width, height] = size.map(value => number(value, 70, 800, "paper dimension in mm"));
  if (orientation === "landscape") [width, height] = [height, width];
  const margins = Object.fromEntries(["top", "right", "bottom", "left"].map(side =>
    [side, number(input.margins?.[side] ?? 17, 0, 220, `margin ${side} (mm)`)]));
  const columns = integer(input.columns ?? 2, 1, 4, "columns");
  const gutter = number(input.gutter ?? 8, 0, 45, "gutter (mm)");
  const longWidth = integer(input.longWidth ?? 1200, 320, 4800, "long image width (pixels)");
  const ppi = integer(input.ppi ?? 144, 72, 300, "ppi");
  if ((width - margins.left - margins.right - (columns - 1) * gutter) / columns < 26 ||
      height - margins.top - margins.bottom < 35 ||
      (longWidth * 25.4 / ppi) - margins.left - margins.right < 26) throw new Error("Paper or image leaves insufficient room for text");
  const font = input.font ?? ["New Computer Modern", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei"];
  if (!Array.isArray(font) || font.length === 0 || font.some(value => typeof value !== "string" || !value.trim())) {
    throw new Error("font must be a non-empty list of font family names");
  }
  const lines = (name) => {
    const list = input[name] ?? [];
    if (!Array.isArray(list) || list.some(value => !Number.isSafeInteger(value) || value < 1)) {
      throw new Error(`${name} must contain 1-based source line numbers`);
    }
    return list;
  };
  return { width, height, margins, columns, gutter, font,
    fontSize: number(input.fontSize ?? 10.5, 6, 30, "fontSize (pt)"),
    lineSpacing: number(input.lineSpacing ?? .55, .15, 2, "lineSpacing"),
    headingScale: number(input.headingScale ?? 1, .65, 2, "headingScale"),
    imageScale: number(input.imageScale ?? 1, .2, 2, "imageScale"),
    longWidth, ppi,
    pageBreakBefore: lines("pageBreakBefore"), columnBreakBefore: lines("columnBreakBefore"),
    spanBefore: lines("spanBefore"),
  };
}

async function localImages(nodes, base) {
  const found = new Set();
  function collect(node) {
    if (node.kind === "image" && node.url) found.add(node.url);
    node.children?.forEach(collect);
  }
  nodes.forEach(collect);
  const images = new Map();
  const perImageLimit = 12 * 1024 * 1024;
  const totalLimit = 32 * 1024 * 1024;
  let usedBytes = 0;
  for (const url of found) {
    try {
      const inline = /^data:image\/(svg\+xml|png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/u.exec(url);
      if (inline) {
        const size = Buffer.byteLength(inline[2], "base64");
        if (size <= perImageLimit && size + usedBytes <= totalLimit) {
          images.set(url, url);
          usedBytes += size;
        }
        continue;
      }
      if (/^[\w+.-]+:|^[/\\]/u.test(url)) continue;
      const file = await realpath(resolve(base, decodeURIComponent(url)));
      const path = relative(base, file);
      const type = mime.get(extname(file).toLowerCase());
      if (path === ".." || path.startsWith(".." + sep) || isAbsolute(path) || !type) continue;
      const { size } = await stat(file);
      if (size > perImageLimit || size + usedBytes > totalLimit) continue;
      images.set(url, `data:image/${type};base64,${(await readFile(file)).toString("base64")}`);
      usedBytes += size;
    } catch { /* The asset list reports missing or unsupported images. */ }
  }
  return Object.fromEntries(images);
}
