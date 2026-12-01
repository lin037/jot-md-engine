import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const root = dirname(fileURLToPath(import.meta.url));
const sample = resolve(root, "fixtures/technical-report.md");
const scratch = await mkdtemp(resolve(tmpdir(), "jot-export-smoke-"));
const large = process.argv.includes("--large");
const boundary = process.argv.includes("--boundary");
async function exportDocument(markdown, dir, args = []) {
  const output = resolve(scratch, dir);
  await execute(process.execPath, [resolve(root, "export.mjs"), markdown, "--out", output, ...args], {
    timeout: 150_000,
  });
  return output;
}
const readReport = async output => JSON.parse(await readFile(resolve(output, "report.json"), "utf8"));
const readPdf = async (output, name = "document.pdf") => {
  const pdf = resolve(output, name);
  const { stdout: meta } = await execute("pdfinfo", ["-url", pdf]);
  const { stdout: info } = await execute("pdfinfo", [pdf]);
  const { stdout: body } = await execute("pdftotext", ["-layout", pdf, "-"], { maxBuffer: 5 * 1024 * 1024 });
  const { stdout: raw } = await execute("pdftotext", ["-raw", pdf, "-"], { maxBuffer: 5 * 1024 * 1024 });
  const pageSize = /^Page size:\s+([\d.]+) x ([\d.]+) pts/mu.exec(info).slice(1, 3).map(Number);
  const pages = body.split("\f").map(page => page.trim());
  if (pages.at(-1) === "") pages.pop();
  assert.equal(pages.length, Number(/^Pages:\s+(\d+)/mu.exec(info)[1]));
  return { pageSize, links: meta, text: body, raw, pages };
};
async function pngSize(file) {
  const data = await readFile(file);
  assert.equal(data.subarray(1, 4).toString(), "PNG");
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

async function markerPositions(output, name) {
  const { stdout } = await execute("pdftotext", ["-bbox", resolve(output, name), "-"]);
  const positions = new Map();
  const pages = [...stdout.matchAll(/<page [^>]+>([\s\S]*?)<\/page>/gu)];
  for (const [page, match] of pages.entries()) {
    for (const word of match[1].matchAll(/<word xMin="([^"]+)" yMin="([^"]+)" xMax="[^"]+" yMax="[^"]+">([A-Z]+MARK)<\/word>/gu)) {
      positions.set(word[3], { page, x: Number(word[1]), y: Number(word[2]) });
    }
  }
  return positions;
}

async function assertFigureFlow() {
  const source = resolve(scratch, "figure-flow.md");
  const config = resolve(scratch, "figure-flow.json");
  await writeFile(source, [
    "INTROMARK", "", "![A wide source image](./figure.svg)", "",
    "**Figure 1:** CAPTIONMARK", "", "FOLLOWMARK", "",
  ].join("\n"));
  await writeFile(resolve(scratch, "figure.svg"), [
    '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="140" viewBox="0 0 720 140">',
    '<rect width="720" height="140" fill="#e5eeea"/>',
    '<text x="310" y="80" font-size="34">FIGUREMARK</text></svg>',
  ].join(""));
  const options = { paper: "A5", columns: 2 };
  for (const wide of [false, true]) {
    await writeFile(config, JSON.stringify({ ...options, spanBefore: wide ? [3] : [] }));
    const output = await exportDocument(source, wide ? "figure-wide" : "figure-column",
      ["--config", config, "--formats", "pdf", "--compare-html"]);
    for (const name of ["document.pdf", "chromium-reference.pdf"]) {
      const positions = await markerPositions(output, name);
      const intro = positions.get("INTROMARK");
      const figure = positions.get("FIGUREMARK");
      const caption = positions.get("CAPTIONMARK");
      const following = positions.get("FOLLOWMARK");
      assert(intro && caption && following, `${name} renders the three reading-order markers`);
      const before = (a, b) => a.page < b.page || (a.page === b.page && a.y < b.y);
      if (name === "document.pdf") {
        assert(figure, "The Typst PDF keeps the SVG text");
        assert(before(intro, figure) && before(figure, caption) && before(caption, following),
          `Typst must keep the source ordering in ${wide ? "full width" : "one column"}: ${JSON.stringify([...positions])}`);
        assert.equal(figure.page, caption.page);
        assert(wide ? figure.x > intro.x + 80 : figure.x < intro.x + 80,
          "Only an explicit span moves the figure across the page");
      }
      assert(before(intro, caption) && before(caption, following),
        `${name} places the caption before the following prose`);
    }
  }
  console.log("Ordered figure, attached caption, and explicit span passed.");
}

try {
  if (process.argv.includes("--figures")) await assertFigureFlow();
  const output = await exportDocument(sample, "report", [
    "--config", resolve(root, "fixtures/report-settings.json"), "--compare-html",
  ]);
  const report = await readReport(output);
  const paged = await readPdf(output);
  const reference = await readPdf(output, "chromium-reference.pdf");
  assert.equal(report.assets, 4, "one local SVG, one Mermaid SVG and two KaTeX formulas");
  assert.deepEqual(report.warnings, []);
  assert(Math.abs(paged.pageSize[0] - 595.276) < .1 && Math.abs(paged.pageSize[1] - 841.89) < .1);
  const images = report.files.filter(name => /^page-\d+\.png$/u.test(name));
  assert.equal(images.length, paged.pages.length);
  const preview = await readFile(resolve(output, "preview.png"));
  const firstPage = await readFile(resolve(output, images[0]));
  assert(preview.equals(firstPage), "the preview and first exported page image match");
  assert.match(paged.raw, /Semantic nodes/u, "the exported Mermaid SVG has a text layer");
  const [longWidth, longHeight] = await pngSize(resolve(output, "long.png"));
  assert.equal(longWidth, report.settings.longWidth);
  assert(Math.abs(longHeight - report.longImageHeight) < 3);
  assert(longHeight > (await pngSize(resolve(output, images[0])))[1]);
  for (const result of [paged, reference]) {
    assert(result.pages.length >= 3);
    assert(result.pages[0].startsWith("文档导出实验"));
    assert.match(result.pages.at(-1), /^04 断页后的确认/u);
    assert(result.raw.replace(/\s/gu, "").includes("正文仍然可搜索和复制"), "the PDF preserves selectable Chinese text");
    assert.match(result.text, /Final report marker\. 验证结束。/u);
    assert.match(result.links, /https:\/\/example\.org\/reference/u);
    assert(result.pages.slice(0, -1).filter(page => page.includes("Trace ID")).length >= 2);
    const ids = result.text.match(/trace-\d{2}/gu) ?? [];
    assert.equal(ids.length, 63);
    assert.equal(new Set(ids).size, 63);
  }
  console.log(`Report smoke passed. PDF ${paged.pages.length} pages, long image ${longWidth}×${longHeight}.`);

  const custom = resolve(scratch, "custom.md");
  const customSettings = resolve(scratch, "custom.json");
  await writeFile(custom, "# Print layout\nColumn start marker.\n\nForced right-column marker.\n");
  await writeFile(customSettings, JSON.stringify({ paper: [140, 198], orientation: "landscape",
    columns: 2, margins: { top: 8, bottom: 12, left: 10, right: 14 }, fontSize: 11, columnBreakBefore: [4],
  }));
  const layout = await readPdf(await exportDocument(custom, "custom", ["--config", customSettings, "--formats", "pdf"]));
  assert(Math.abs(layout.pageSize[0] - 198 * 72 / 25.4) < .1);
  assert(Math.abs(layout.pageSize[1] - 140 * 72 / 25.4) < .1);
  assert.equal(layout.pages.length, 1);
  assert.match(layout.text, /Print layout {5,}Forced right-column marker/u,
    "the forced column break moves subsequent text to the other column on the same page");
  console.log("Custom landscape paper and manual column break passed.");

  if (boundary) {
    const file = resolve(scratch, "boundary.md");
    const config = resolve(scratch, "boundary.json");
    const tallRow = "Material a single row needs to retain. ".repeat(150);
    const code = Array.from({ length: 45 }, (_, index) => `CODE-${String(index).padStart(2, "0")}`).join("\n");
    const content = [
      "# Boundary check", "", ...Array.from({length: 6}, () => "Existing paragraph before the heading.\n"),
      "## Sticky heading", "FIRST-PARAGRAPH-STAYS-WITH-HEADING.",
      "Another line stays with the heading when a page fills.",
      "", "![Tall diagram](./tall.svg)", "", "| Table key | Description |", "| --- | --- |",
      `| Tall row | ROW-START. ${tallRow} ROW-END. |`, "| Final row | TABLE-COMPLETE. |",
      "", "```text", code, "```", "", "FINAL-BOUNDARY.",
    ].join("\n");
    await writeFile(file, content);
    await writeFile(resolve(scratch, "tall.svg"), [
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="1600" viewBox="0 0 240 1600">',
      '<rect width="240" height="1600" fill="#e7f0ec"/>',
      '<text x="10" y="50" font-size="28">TALL-TOP</text>',
      '<text x="10" y="1550" font-size="28">TALL-BOTTOM</text></svg>',
    ].join(""));
    await writeFile(config, JSON.stringify({ paper: [140, 116], columns: 1,
      fontSize: 11, margins: { top: 10, bottom: 12, left: 11, right: 11 },
    }));
    const edge = await exportDocument(file, "boundary", ["--config", config, "--formats", "pdf", "--compare-html"]);
    const edgeReport = await readReport(edge);
    assert.equal(edgeReport.assets, 1);
    assert.deepEqual(edgeReport.warnings, []);
    for (const name of ["document.pdf", "chromium-reference.pdf"]) {
      const out = await readPdf(edge, name);
      assert(out.pages.some(page => page.includes("Sticky heading") && page.includes("FIRST-PARAGRAPH")),
        `${name} keeps the heading and the start of its paragraph on one page`);
      for (const marker of ["ROW-START.", "ROW-END.", "TABLE-COMPLETE.", "CODE-00", "CODE-44", "FINAL-BOUNDARY."]) {
        assert(out.text.includes(marker), `${name} preserves ${marker}`);
      }
      assert.match(out.pages.at(-1), /FINAL-BOUNDARY/u);
    }
    const pagedEdge = await readPdf(edge);
    assert(pagedEdge.pages.some(page => page.includes("TALL-TOP") && page.includes("TALL-BOTTOM")),
      "the oversized SVG is fitted as a whole on one page");
    console.log("Boundary cases passed for sticky headings, oversized diagrams and table rows, and long code.");
  }

  if (large) {
    const file = resolve(scratch, "mixed-1mib.md");
    await copyFile(resolve(root, "fixtures/architecture.svg"), resolve(scratch, "architecture.svg"));
    const prefix = Buffer.concat([await readFile(sample), Buffer.from("\n\n")]);
    const suffix = Buffer.from("\n\nLAST-LARGE-EXPORT.\n");
    const paragraph = Buffer.from(("Snapshot export preserves search, reading order, and bilingual text. 导出性能基准。 " +
      "The reader should see identical content when a page image is rendered. ").repeat(3) + "\n\n");
    const remaining = 1024 * 1024 - prefix.length - suffix.length;
    const repeated = Array.from({ length: Math.floor(remaining / paragraph.length) }, () => paragraph);
    await writeFile(file, Buffer.concat([prefix, ...repeated, Buffer.alloc(remaining % paragraph.length, "z"), suffix]));
    const big = await exportDocument(file, "big", ["--formats", "pdf,long", "--compare-html"]);
    const metrics = await readReport(big);
    assert.equal(metrics.bytes, 1024 * 1024);
    assert.match(metrics.warnings.join("\n"), /exceeds the raster budget/u);
    assert(!metrics.files.includes("long.png"));
    for (const name of ["document.pdf", "chromium-reference.pdf"]) {
      const result = await readPdf(big, name);
      assert.match(result.pages.at(-1), /LAST-LARGE-EXPORT\./u);
      assert.equal([...result.raw.matchAll(/Snapshot/gu)].length, repeated.length * 3,
        `${name} retains every repeated paragraph, in addition to the final sentinel`);
      console.log(`${name} retained the final marker in ${result.pages.length} pages.`);
    }
    console.log("1 MiB export timings in ms", metrics.timingsMs);
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
