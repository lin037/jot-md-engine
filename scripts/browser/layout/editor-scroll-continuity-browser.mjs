import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connectCdp, findChrome, stopProcess, waitForChromePage, waitForEvaluation, waitForHttp } from "../support/browser-test-utils.mjs";

const shortFences = Array.from({ length: 320 }, (_, index) => {
  const marker = index % 3 === 0 ? "~~~" : "```";
  const language = ["", "js", "text", "rust"][index % 4];
  return `${marker}${language}\nvalue${index}${index % 5 === 0 ? "\nsecond line" : ""}\n${marker}`;
});
const syntax = [
  "# Heading", "## Heading two", "### Heading three", "#### Heading four", "##### Heading five", "###### Heading six",
  "Text with **strong**, *emphasis*, ~~strike~~, `code`, \\*escaped, $x^2$, [link](https://example.test).\nSoft break and hard break  \ncontinued<br>after HTML break",
  "> Nested quote\n> > With **bold** and `code`\n>\n> ```text\n> quoted fence\n> ```",
  "```text\nroot fence\n```",
  "- Item\n  1. Ordered item\n  2. Another item\n- first line  \n  second line\n- [ ] open task\n- [x] finished task",
  "| A | B | C |\n| :--- | :---: | ---: |\n| **A** | `B` | $x$ |\n| one | two\\|pipe | three |",
  "$$\n\\frac{x}{y}\n$$", "---", "![fixture](/pretext-layout.svg)",
  '<img src="/pretext-layout.svg" width="92" alt="HTML image">',
  "`inline` and $\\frac{p}{q}$ on a second line that wraps differently with width; ".repeat(5),
];
const syntaxKinds = [
  "blank-line", "block-quote", "emphasis", "escaped-text", "fenced-code", "hard-break", "heading", "image",
  "inline-break", "inline-code", "inline-math", "link", "list-item", "math-block", "paragraph",
  "strikethrough", "strong", "table", "table-cell", "table-row", "task-marker", "text", "thematic-break",
];
const mixed = Array.from({ length: 320 }, (_, index) => syntax[index % syntax.length]);
const longTable = ["| Anchor | Content |", "| --- | --- |",
  ...Array.from({ length: 520 }, (_, index) =>
    `| SCROLL${index} anchor | ${index % 5 === 0 ? "**wrapped text** and `code` next to a long cell value ".repeat(3) : "short"} |`),
].join("\n");
const wheelSteps = 64;
const wheelPixels = 96;
const layoutTolerance = 3;

export async function verifyScrollContinuity(client, requested = new Set()) {
  const enabled = name => requested.size === 0 || requested.has(name);
  const failures = [];
  await client.command("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  for (const [name, blocks, mode, width, markerSelector] of [
    ["preview-fenced", shortFences, "preview", 760],
    ["preview-mixed", mixed, "preview", 460],
    ["live-fenced", shortFences, "live-preview", 760],
    ["live-mixed", mixed, "live-preview", 460],
    ["source-fenced", shortFences, "source", 760],
    ["split-mixed", mixed, "split", 920],
    ["pretext-mixed", mixed, "pretext", 460, ".jot-pretext-block__preview"],
    ["preview-nested", longTable, "preview", 460, '[data-jot-kind="table-cell"]'],
    ["live-nested", longTable, "live-preview", 460, '[data-jot-kind="table-cell"]'],
  ]) {
    if (!enabled(name)) continue;
    const source = (typeof blocks === "string" ? `Start.\n\n${blocks}` :
      blocks.map((block, index) => `SCROLL${index} anchor\n\n${block}`).join("\n\n")) + "\n\nEnd.";
    await openDocument(client, source, mode, width, markerSelector);
    for (const [direction, fraction] of [[-1, 0.76], [1, 0.24]]) {
      const point = await client.evaluate(`scrollProbe.start(${fraction})`);
      for (let step = 0; step < wheelSteps; step += 1) {
        await client.command("Input.dispatchMouseEvent", { ...point, type: "mouseWheel", deltaX: 0, deltaY: direction * wheelPixels });
        await client.evaluate("scrollProbe.frame()");
      }
      await client.evaluate("scrollProbe.settle()");
      const run = await client.evaluate("scrollProbe.stop()");
      const results = continuity(run, direction);
      const label = `${name} ${direction < 0 ? "up" : "down"}`;
      console.log(`${label}: ${JSON.stringify({ ...results, pageErrors: [...new Set(run.errors)] })}`);
      if (run.errors.length || !run.documentUnchanged || !run.selectionUnchanged) {
        failures.push({ label, errors: [...new Set(run.errors)], documentUnchanged: run.documentUnchanged, selectionUnchanged: run.selectionUnchanged });
      }
      assert.equal(run.wheels, wheelSteps, `${label}: real wheel input reaches the outer pane`);
      assert.equal(Math.round(results.wheelDistance), wheelSteps * wheelPixels, `${label}: actual wheel distance`);
      assert(results.markers > 15 && results.comparisons > 32, `${label}: movement crosses the document`);
      if (results.reversals || results.excess) failures.push({ label, ...results });
    }
  }

  if (enabled("syntax-inventory")) {
    await openDocument(client, syntax.join("\n\n") + "\n", "preview", 460);
    assert.deepEqual(await client.evaluate("scrollProbe.syntaxKinds()"), syntaxKinds, "mixed fixture exercises every renderable syntax kind");
    console.log(`syntax inventory: ${syntaxKinds.length} projected kinds plus the document root`);
  }

  for (const [name, mode, nested] of [
    ["preview-deferred", "preview", false],
    ["live-preview-deferred", "live-preview", false],
    ["preview-nested-deferred", "preview", true],
  ]) {
    if (!enabled(name)) continue;
    const above = "```layout-probe\nabove\n```";
    const below = "```layout-probe\nbelow\n```";
    const blocks = `${above}\n\nSCROLL0 anchor\n\n${below}\n\n` +
      Array.from({ length: 48 }, (_, index) => `SCROLL${index + 1} anchor`).join("\n\n");
    const source = `Start.\n\n${nested ? blocks.replace(/^/gm, "> ") : blocks}`;
    await openDocument(client, source, mode, 760, nested ? '[data-jot-kind="paragraph"]' : undefined);
    await waitForEvaluation(client, 'document.querySelectorAll("[data-layout-probe]").length === 2', 10_000);
    await client.evaluate("scrollProbe.alignAnchor()");
    assert(await client.evaluate('scrollProbe.geometry("above").widgetBottom <= 0'), `${name}: changing block is clipped above the viewport`);
    for (const [target, height, expected] of [["above", 184, 160], ["above", 24, -160], ["below", 184, 0]]) {
      const before = await client.evaluate(`scrollProbe.geometry(${JSON.stringify(target)})`);
      await client.evaluate("scrollProbe.start()");
      await client.evaluate(`scrollProbe.resize(${JSON.stringify(target)}, ${height})`);
      const after = await client.evaluate(`scrollProbe.geometry(${JSON.stringify(target)})`);
      const run = await client.evaluate("scrollProbe.stop()");
      assertGesture(run, name);
      assert.equal(after.widgetHeight, height, `${name}: widget actually resized`);
      assert(Math.abs(after.anchorTop - before.anchorTop) <= layoutTolerance, `${name}: delayed ${target} resize must not move the anchor`);
      assert(Math.abs(after.scrollTop - before.scrollTop - expected) <= layoutTolerance, `${name}: compensate exactly once above the anchor, never below it`);
      const displacement = Math.max(...run.frames.map(frame => Math.abs((frame.markers["0"] ?? Infinity) - before.anchorTop)));
      assert(displacement <= layoutTolerance, `${name}: delayed ${target} resize moved the anchor by ${displacement}px within a frame`);
    }
    console.log(`${name}: delayed growth and shrink above, growth below`);
  }

  if (enabled("live-native-input")) {
    await openDocument(client, "# Start\n\n```layout-probe\nwidget\n```\n\nEnd.\n", "live-preview", 760);
    await waitForEvaluation(client, '!!document.querySelector("[data-layout-probe]")', 10_000);
    await client.evaluate(`(() => {
      const view = scrollProbe.editor.input.view;
      view.focus();
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    })()`);
    const inserted = "# Replaced\n\n```text\nfirst line\nsecond line\n```\n\nA paragraph after the fence.";
    await client.command("Input.insertText", { text: inserted });
    await waitForEvaluation(client, `scrollProbe.editor.confirmedValue === ${JSON.stringify(inserted)}`, 10_000);
    assert.equal(await client.evaluate("scrollProbe.editor.input.view.state.doc.toString()"), inserted);
    assert.equal(await client.evaluate("scrollProbe.editor.value"), inserted);
    assert.deepEqual(await client.evaluate("scrollProbe.errors"), []);
    console.log("live-native-input: native multiline replacement survives widget measurement");
  }

  if (enabled("preview-search") || requested.has("preview-search-nested")) {
    await verifyPreviewSearch(client, requested.has("preview-search-nested"));
  }

  assert.deepEqual(failures, [], "visible content must not reverse or move independently of the input");
}

async function verifyPreviewSearch(client, nestedOnly) {
  const source = "Opening **needle and needle**.\n\n" + Array.from({ length: 1_800 }, (_, index) =>
    `Paragraph ${index}: unchanged text.`).join("\n\n") + "\n\nFinish at **needle** and alpha-BETA";
  const selector = ".jot-markdown-editor__preview-search .jot-search-input[name=search]";
  const field = JSON.stringify(selector);
  const press = async (key, modifiers = 0) => {
    await client.command("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers });
    await client.command("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers });
  };
  const visibleHit = (context, text) => `(() => {
    const editor = scrollProbe.editor, pane = editor.surfacePane.getBoundingClientRect();
    return [...(CSS.highlights.get('jot-preview-search-current') || [])].some(range => {
      const bounds = range.getBoundingClientRect();
      return range.toString() === ${JSON.stringify(text)} &&
        range.startContainer.parentElement.closest('[data-jot-kind="paragraph"]')?.textContent.includes(${JSON.stringify(context)}) &&
        bounds.top >= pane.top - 1 && bounds.bottom <= pane.bottom + 1;
    });
  })()`;
  for (const mode of nestedOnly ? [] : ["preview", "pretext"]) {
    console.log(`${mode}-search: opening fixture`);
    await openDocument(client, mode === "pretext" ? source.replaceAll("**", "") : source, mode, 650);
    const assertNoErrors = async stage => {
      await client.evaluate("scrollProbe.frame()");
      assert.deepEqual(await client.evaluate("scrollProbe.errors"), [], `${mode}: ${stage}`);
    };
    await beginSearchChecks(client, mode);
    await client.evaluate("scrollProbe.editor.focus(); window.searchBefore = { revision: scrollProbe.editor.revision, selection: scrollProbe.editor.input.view.state.selection };");
    const modifier = await client.evaluate("navigator.platform.includes('Mac') ? 4 : 2");
    await press("f", modifier);
    await waitForEvaluation(client, `document.activeElement.matches(${field})`, 5_000);
    await assertNoErrors("open search");
    assert.equal(await client.evaluate(`document.querySelector(${field}).closest('.jot-search-panel').querySelector('[name=replace]')`), null);
    await client.command("Input.insertText", { text: "needle" });
    await waitForEvaluation(client, visibleHit("Opening", "needle"), 10_000);
    await assertNoErrors("initial match");
    const first = await client.evaluate("[...CSS.highlights.get('jot-preview-search-current')][0].startOffset");
    await press("Enter");
    await waitForEvaluation(client, `(${visibleHit("Opening", "needle")}) && [...CSS.highlights.get('jot-preview-search-current')][0].startOffset > ${first}`, 5_000);
    await press("Enter");
    await waitForEvaluation(client, visibleHit("Finish", "needle"), 10_000);
    await assertNoErrors("offscreen match");
    await press("Enter");
    await waitForEvaluation(client, visibleHit("Opening", "needle"), 10_000);
    await assertNoErrors("wraparound");
    await press("Enter", 8);
    await waitForEvaluation(client, visibleHit("Finish", "needle"), 10_000);
    assert.equal(await client.evaluate(`scrollProbe.editor.mode`), mode);
    assert(await client.evaluate(`scrollProbe.editor.revision === searchBefore.revision && searchBefore.selection.eq(scrollProbe.editor.input.view.state.selection) && scrollProbe.editor.value === scrollProbe.source`));

    await client.evaluate(`scrollProbe.editor.setSearchQuery({search:'[' , regexp: true});`);
    assert.equal(await client.evaluate(`document.querySelector(${field}).getAttribute('aria-invalid')`), "true");
    assert.equal(await client.evaluate("scrollProbe.editor.findNext()"), false);
    await client.evaluate(`scrollProbe.editor.setSearchQuery({search:'beta$', regexp:true, caseSensitive:false});`);
    assert(await client.evaluate("scrollProbe.editor.findNext()"));
    await waitForEvaluation(client, visibleHit("Finish", "BETA"), 10_000);
    await press("Escape");
    assert(await client.evaluate("document.activeElement === scrollProbe.editor.surfacePane && !document.querySelector('.jot-search-panel') && !CSS.highlights.has('jot-preview-search-current')"));
    await assertNoErrors("close search");
    console.log(`${mode}-search: keyboard, offscreen reveal, exact distinct matches, wraparound, regex, immutable source and selection`);
  }
  const code = ["```text", ...Array.from({ length: 520 }, (_, index) => `code_line_${index}`), "```"].join("\n");
  const table = ["| Label | Value |", "| --- | --- |",
    ...Array.from({ length: 520 }, (_, index) => `| Table row ${index} | cell_value_${index} |`)].join("\n");
  await openDocument(client, `Start.\n\n${code}\n\n${table}\n\nEnd.`, "preview", 600);
  await beginSearchChecks(client, "nested preview");
  await client.evaluate("scrollProbe.editor.setReadOnly(true); scrollProbe.editor.openSearch()");
  for (const text of ["code_line_490", "cell_value_490"]) {
    assert.equal(await client.evaluate(`scrollProbe.editor.surfacePane.textContent.includes(${JSON.stringify(text)})`), false);
    assert(await client.evaluate(`scrollProbe.editor.setSearchQuery({ search: ${JSON.stringify(text)} }); scrollProbe.editor.findNext()`));
    await waitForEvaluation(client, `(() => {
      const viewport = scrollProbe.editor.surfacePane.getBoundingClientRect();
      const hits = [...(CSS.highlights.get('jot-preview-search-current') || [])];
      return hits.some(range => {
        const bounds = range.getBoundingClientRect();
        return range.toString() === ${JSON.stringify(text)} && bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1;
      });
    })()`, 15_000).catch(async error => {
      console.error("nested search geometry", await client.evaluate(`(() => {
        const pane = scrollProbe.editor.surfacePane;
        return {errors:scrollProbe.errors, scrollTop:pane.scrollTop, rootContents:pane.textContent.includes(${JSON.stringify(text)}),
          axes:[...pane.querySelectorAll('[data-jot-virtual-source-axis]')].map(axis=>({name:axis.className, parent:axis.closest('[data-jot-source-from]')?.dataset.jotKind, children:[...axis.children].filter(node=>node.dataset.jotVirtualIndex!==undefined).slice(0,4).map(node=>[node.dataset.jotVirtualIndex,node.getAttribute('data-jot-source-from')])})),
          marker:pane.querySelector('[data-jot-preview-search-current]')?.outerHTML.slice(0,500),
          highlight:[...(CSS.highlights.get('jot-preview-search-current')||[])].map(range=>[range.toString(),range.getBoundingClientRect().toJSON()])};
      })()`));
      throw error;
    });
  }
  assert.equal(await client.evaluate(`scrollProbe.editor.openSearch({ replace: true })`), false);
  assert.equal(await client.evaluate("scrollProbe.editor.mode"), "preview");
  assert.deepEqual(await client.evaluate("scrollProbe.errors"), []);
  console.log("preview-search-nested: offscreen virtual code lines and table rows, read-only replace guard");
}

async function beginSearchChecks(client, label) {
  const startup = await client.evaluate("scrollProbe.errors.splice(0)");
  assert(startup.every(error => error === "ResizeObserver loop completed with undelivered notifications."), `${label}: unexpected startup errors ${JSON.stringify(startup)}`);
  if (startup.length > 0) console.log(`${label}: observed ${startup.length} ResizeObserver notification warning(s) before opening search`);
}

async function openDocument(client, source, mode, width, markerSelector) {
  await client.evaluate(`scrollProbe.open(${JSON.stringify(source)}, ${JSON.stringify(mode)}, ${width}, ${JSON.stringify(markerSelector)})`);
  await waitForEvaluation(client, 'scrollProbe.editor.session.adapter.analysis?.state === "complete"', 30_000);
  await client.evaluate("scrollProbe.settle()");
}

function assertGesture(run, label) {
  assert.deepEqual(run.errors, [], `${label}: no editor or page errors`);
  assert(run.documentUnchanged && run.selectionUnchanged, `${label}: preserve document, revision and selection`);
}

function continuity(run, direction) {
  const markers = new Set(run.frames.flatMap(frame => Object.keys(frame.markers)));
  const first = run.frames[0], last = run.frames.at(-1);
  const wheelDistance = direction * (last.top - first.top - last.writtenTop);
  let comparisons = 0, reversals = 0, excess = 0, maxError = 0;
  const examples = [];
  for (let index = 1; index < run.frames.length; index += 1) {
    const before = run.frames[index - 1], after = run.frames[index];
    const matched = Object.entries(after.markers).filter(([key]) => Object.hasOwn(before.markers, key));
    if (matched.length === 0) continue;
    const movement = matched.map(([key, top]) => direction * (before.markers[key] - top)).sort((left, right) => left - right);
    const middle = movement[Math.floor(movement.length / 2)];
    const input = direction * (after.top - before.top - (after.writtenTop - before.writtenTop));
    const error = middle - input;
    comparisons += 1;
    maxError = Math.max(maxError, Math.abs(error));
    if (middle < -layoutTolerance) reversals += 1;
    if (Math.abs(error) > layoutTolerance) excess += 1;
    if ((middle < -layoutTolerance || Math.abs(error) > layoutTolerance) && examples.length < 5) {
      examples.push({ movement, input, error, scrollTop: [before.top, after.top], markers: matched.map(([key]) => key) });
    }
  }
  return { markers: markers.size, comparisons, wheelDistance, reversals, excess, maxError, examples };
}

export function installScrollProbe(MarkdownEditor, createWorker) {
  const delayedBlock = {
    id: "scroll-layout-probe",
    codeBlocks: [{
      languages: ["layout-probe"],
      render({ document, source }) {
        const node = document.createElement("div");
        node.dataset.layoutProbe = source.trim();
        node.style.height = "24px";
        return node;
      },
    }],
  };
  const probe = window.scrollProbe = {
    errors: [],
    frame: () => new Promise(resolve => requestAnimationFrame(resolve)),
    async open(source, mode, width, markerSelector) {
      this.editor?.dispose();
      this.worker?.terminate();
      this.errors = [];
      this.source = source;
      const root = document.createElement("div");
      root.style.cssText = `width:${width}px;height:520px;margin:10px`;
      document.body.replaceChildren(root);
      this.worker = createWorker();
      this.editor = new MarkdownEditor({ root, mode, plugins: [delayedBlock], onError: error => this.errors.push(String(error)), session: {
        endpoint: this.worker, source, documentId: "scroll-continuity", generation: 1,
        syntaxProfile: { id: "default", version: 1, enabledExtensions: [
          { id: "html-inline", version: "1.0.0" },
          { id: "commonmark-fence-language", version: "1.0.0" },
        ] },
      } });
      await this.editor.open();
      const previewPane = mode === "preview" || mode === "pretext" || mode === "split";
      this.pane = previewPane ? this.editor.surfacePane : this.editor.input.view.scrollDOM;
      this.selector = markerSelector ?? (previewPane ? '.jot-editor-content > [data-jot-kind="paragraph"]' : ".cm-line");
    },
    async settle() {
      await this.frame();
      await this.editor.settled();
      for (let frame = 0; frame < 6; frame += 1) await this.frame();
    },
    async syntaxKinds() {
      const store = this.editor.session.adapter.projection;
      const total = store.totalChildren("0", "syntax-children");
      await this.editor.session.project([{ parentId: "0", axis: "syntax-children", window: { type: "index", from: 0, toExclusive: total }, maxDepth: 12 }]);
      const kinds = new Set();
      const visit = node => {
        kinds.add(node.kind);
        if (node.content.type === "structured") node.content.children.forEach(visit);
      };
      store.nodes("0", "syntax-children", 0, total).forEach(visit);
      return [...kinds].sort();
    },
    marks() {
      const markers = {};
      const pane = this.pane.getBoundingClientRect();
      for (const element of this.pane.querySelectorAll(this.selector)) {
        const label = /^SCROLL(\d+) anchor/.exec(element.textContent)?.[1];
        if (label === undefined) continue;
        const bounds = element.getBoundingClientRect();
        if (bounds.bottom > pane.top && bounds.top < pane.bottom) markers[label] = bounds.top - pane.top;
      }
      return markers;
    },
    async alignAnchor() {
      const top = this.marks()["0"];
      if (top === undefined) throw new Error("Missing resize anchor");
      this.pane.scrollTop += top - 6;
      await this.settle();
    },
    geometry(target) {
      const widget = this.pane.querySelector(`[data-layout-probe="${target}"]`).getBoundingClientRect();
      return { anchorTop: this.marks()["0"], widgetHeight: widget.height, widgetBottom: widget.bottom - this.pane.getBoundingClientRect().top, scrollTop: this.pane.scrollTop };
    },
    async resize(target, height) {
      this.pane.querySelector(`[data-layout-probe="${target}"]`).style.height = `${height}px`;
      await this.settle();
    },
    async start(fraction) {
      const pane = this.pane;
      if (fraction !== undefined) {
        pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * fraction;
        await this.settle();
      }
      const before = this.editor.input.view.state.selection;
      this.originalState = { revision: this.editor.revision, selection: before };
      this.wheels = 0;
      this.frames = [];
      this.onWheel = () => { this.wheels += 1; };
      pane.addEventListener("wheel", this.onWheel, { passive: true });
      const property = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
      let writtenTop = 0;
      Object.defineProperty(pane, "scrollTop", {
        configurable: true,
        get() { return property.get.call(this); },
        set(value) {
          const before = property.get.call(this);
          property.set.call(this, value);
          writtenTop += property.get.call(this) - before;
        },
      });
      const sample = () => {
        this.frames.push({ markers: this.marks(), top: pane.scrollTop, writtenTop });
      };
      sample();
      this.sentinel = document.createElement("div");
      this.sentinel.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;inset:0 auto auto 0;height:1px";
      document.body.append(this.sentinel);
      let width = 1;
      const tick = () => {
        width = width === 1 ? 2 : 1;
        this.sentinel.style.width = `${width}px`;
        this.request = requestAnimationFrame(tick);
      };
      this.frameObserver = new ResizeObserver(() => { this.sampleTask = setTimeout(sample, 0); });
      this.frameObserver.observe(this.sentinel);
      this.request = requestAnimationFrame(tick);
      const bounds = pane.getBoundingClientRect();
      return { x: Math.round(bounds.left + 8), y: Math.round(bounds.top + bounds.height / 2) };
    },
    stop() {
      cancelAnimationFrame(this.request);
      clearTimeout(this.sampleTask);
      this.frameObserver.disconnect();
      this.sentinel.remove();
      this.pane.removeEventListener("wheel", this.onWheel);
      delete this.pane.scrollTop;
      const { frames, wheels, errors, originalState } = this;
      return {
        frames, wheels, errors,
        documentUnchanged: this.source === this.editor.value && this.source === this.editor.confirmedValue && originalState.revision === this.editor.revision,
        selectionUnchanged: originalState.selection.eq(this.editor.input.view.state.selection),
      };
    },
  };
  window.addEventListener("error", event => probe.errors.push(event.message));
  window.addEventListener("unhandledrejection", event => probe.errors.push(String(event.reason)));
}

async function runFromSource() {
  const port = Number(process.env.JOT_SCROLL_CONTINUITY_PORT ?? 4318);
  const root = process.cwd();
  const fixture = `http://127.0.0.1:${port}/@fs${root}/scripts/browser/support/editor-browser-fixture.html`;
  const profile = mkdtempSync(resolve(tmpdir(), "jot-scroll-continuity-"));
  let server, chrome, client;
  try {
    server = spawn(resolve("node_modules/.bin/vite"), ["--config", "apps/demo/vite.config.mjs", "--port", String(port), "--strictPort"], { stdio: "ignore" });
    await waitForHttp(`http://127.0.0.1:${port}/`, 15_000);
    chrome = spawn(process.env.CHROME_BIN ?? findChrome(), ["--headless=new", "--no-first-run", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, fixture], { stdio: ["ignore", "ignore", "pipe"] });
    client = await connectCdp(await waitForChromePage(chrome, profile, 0, fixture));
    await waitForEvaluation(client, 'document.title === "Jot native component integration fixture"', 10_000);
    await client.evaluate(`(async () => {
      const { MarkdownEditor } = await import(${JSON.stringify(`/@fs${root}/packages/editor/src/index.ts`)});
      (${installScrollProbe})(MarkdownEditor, () => new Worker("/src/worker.ts", { type: "module" }));
    })()`);
    await verifyScrollContinuity(client, new Set(process.argv.slice(2)));
  } finally {
    client?.socket.close();
    await stopProcess(chrome);
    await stopProcess(server);
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runFromSource();
