import { EditorDocumentSession } from "@jot-md/editor/adapter";
import { createKaTeXRenderer } from "@jot-md/editor/math";
import { StaticDocumentRenderer } from "@jot-md/editor/render";
import "@jot-md/editor/styles.css";

const markdown = [
  "# 混合文档 😀", "", "> $$", "> x^2 + 1", "> $$", "",
  "| Name | Count |", "| :--- | ---: |", "| **one** | 2 |", "",
  "```js", "const count = 2;", "```", "",
  "```diagram-test", "diagram body", "```", "", "![fixture](sample.svg)",
].join("\r\n");

const diagramSource = 'code[data-language="diagram-test"]';
const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function projectSnapshot() {
  const worker = new Worker(new URL("./static-worker.mjs", import.meta.url), { type: "module" });
  const session = new EditorDocumentSession({
    endpoint: worker, documentId: "packaged-static", generation: 1, source: markdown, mode: "preview",
    syntaxProfile: { id: "default", version: 1, enabledExtensions: [
      { id: "commonmark-fence-language", version: "1.0.0" },
    ] },
  });
  try {
    await session.open({ visibleRanges: [] });
    if (session.adapter.analysis?.state !== "complete") {
      await new Promise((resolve, reject) => {
        const unsubscribe = session.subscribe(({ analysis }) => {
          if (analysis?.state === "complete" || analysis?.state === "failed" || analysis?.state === "cancelled") {
            unsubscribe();
            if (analysis.state === "complete") resolve();
            else reject(new Error(`Static fixture analysis ${analysis.state}`));
          }
        });
      });
    }
    const { renderPatch } = await session.projectRoot(0, 128, 12);
    const projection = renderPatch?.operations.find(op => op.parentId === "0" && op.axis === "syntax-children");
    check(projection && projection.inserted.length === projection.totalChildren, "expected the full root projection");
    const source = session.adapter.text.text;
    check(source === markdown.replaceAll("\r\n", "\n"), "expected the confirmed normalized source");
    return { source, nodes: projection.inserted };
  } finally {
    session.dispose();
    worker.terminate();
  }
}

function mountSnapshot({ source, nodes }, plugins, resolveImageSrc = () => undefined) {
  const root = document.createElement("article");
  root.style.width = "640px";
  document.body.append(root);
  const renderer = new StaticDocumentRenderer({ root, source, plugins, renderMath: createKaTeXRenderer(), resolveImageSrc });
  root.append(...nodes.map(node => renderer.mount(node)));
  return { root, renderer };
}

function diagramPlugin(render) {
  return { id: "candidate-diagram", codeBlocks: [{ languages: ["diagram-test"], staticOutput: true, render }] };
}

function diagramNode() {
  const figure = document.createElement("figure");
  figure.textContent = "Rendered diagram";
  return figure;
}

function checkTablePreferences({ source, nodes }) {
  const node = nodes.find(n => n.kind === "table");
  const root = document.createElement("article");
  document.body.append(root);
  try {
    for (const [columns, widths, expected] of [
      [2, [[0, 160], [1, 480]], 25],
      [2, [[1, 480]], 25],
      [3, [[0, 160]], undefined],
      [2, [[0, 160], [0, 480]], undefined],
    ]) {
      const renderer = new StaticDocumentRenderer({ root, source, table: {
        resolveTableKey({ sourceRange, columnCount }) {
          check(sourceRange.from === node.sourceRange.from && columnCount === 2, "invalid table identity");
          return "saved";
        },
        widthStorage: { load: key => key === "saved" ? { columns, basis: 640, widths } : undefined },
      } });
      root.replaceChildren(renderer.mount(node));
      for (const width of [640, 400, 800]) {
        root.style.width = width + "px";
        renderer.layout();
        const shares = [...root.querySelectorAll("col")].map(c => parseFloat(c.style.width));
        check(shares.length === 2 && Math.abs(shares[0] + shares[1] - 100) < .01, "invalid column total");
        check(expected ? Math.abs(shares[0] - expected) < .01 : Math.abs(shares[0] - 25) > 1,
          "table proportions or invalid preference fallback");
      }
    }
  } finally {
    root.remove();
  }
}

async function checkReady(snapshot) {
  let fail = false;
  const plugin = diagramPlugin(({ source, element }) => {
    check(source.trim() === "diagram body" && element.isConnected, "expected diagram source and mounted context");
    if (fail) throw new Error("fixture plugin failure");
    return diagramNode();
  });
  const { root, renderer } = mountSnapshot(snapshot, [plugin], destination =>
    destination === "sample.svg" ? "/pending-image.svg" : undefined);
  try {
    const { signal } = new AbortController();
    await renderer.prepare(signal);
    check(root.querySelector("h1")?.textContent === "混合文档 😀", "expected rendered heading");
    check(root.querySelector("blockquote .jot-math-block .katex"), "expected KaTeX inside the block quote");
    check(root.querySelectorAll('thead th[scope="col"]').length === 2 &&
      root.querySelector("tbody td strong")?.textContent === "one" &&
      root.querySelector("tbody td:last-child")?.style.textAlign === "right" &&
      root.querySelector("col")?.style.width.endsWith("%"), "expected a semantic table with computed columns");
    check(root.querySelector('code[data-language="js"] .jot-syntax-keyword')?.textContent === "const",
      "expected code highlighting by prepare completion");
    check(root.querySelector("figure")?.textContent === "Rendered diagram", "expected the static plugin to render");
    const image = root.querySelector('img[alt="fixture"]');
    check(image?.getAttribute("src") === "/pending-image.svg" && !image.complete,
      "prepare must finish while the image is still pending");

    fail = true;
    await renderer.refreshDiagrams(signal);
    const fallback = root.querySelector('[data-jot-static-fallback="candidate-diagram"]');
    check(fallback?.querySelector(diagramSource)?.textContent.trim() === "diagram body" && !root.querySelector("figure"),
      "a plugin failure must restore readable source and mark the fallback");
    fail = false;
    await renderer.refreshDiagrams(signal);
    check(root.querySelector("figure") && !root.querySelector("[data-jot-static-fallback]"),
      "a successful refresh must clear the fallback marker");
  } finally {
    root.remove();
  }
}

async function expectAbort(work, reason, label) {
  let timeout;
  try {
    await Promise.race([
      work.then(() => { throw new Error(`${label} resolved instead of aborting`); },
        error => check(error === reason, `${label} did not reject with signal.reason`)),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} waited for pending work after abort`)), 2_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function checkPluginCancellation(snapshot, method) {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  let renders = 0;
  const { root, renderer } = mountSnapshot(snapshot, [diagramPlugin(() => {
    renders++;
    started.resolve();
    return result.promise;
  })]);
  try {
    const reason = new Error(`cancel ${method}`);
    const initial = root.innerHTML;
    await expectAbort(renderer[method](AbortSignal.abort(reason)), reason, `pre-aborted ${method}`);
    check(renders === 0 && root.innerHTML === initial, `pre-aborted ${method} must not work or change the DOM`);

    const controller = new AbortController();
    const work = renderer[method](controller.signal);
    await started.promise;
    controller.abort(reason);
    await expectAbort(work, reason, method);
    result.resolve(diagramNode());
    await nextTurn();
    check(root.querySelector(diagramSource) && !root.querySelector("figure"), `${method} applied a cancelled plugin result`);

    await renderer.prepare(new AbortController().signal);
    check(root.querySelector("figure") && root.querySelector('code[data-language="js"] .jot-syntax-keyword'),
      `preparation could not be retried after cancelling ${method}`);
  } finally {
    root.remove();
  }
}

async function checkFontCancellation(snapshot) {
  const { root, renderer } = mountSnapshot({ ...snapshot, nodes: snapshot.nodes.filter(node => node.kind === "table") });
  const fontGate = Promise.withResolvers();
  Object.defineProperty(document.fonts, "ready", { configurable: true, value: fontGate.promise });
  try {
    const controller = new AbortController();
    const work = renderer.prepare(controller.signal);
    const column = root.querySelector("col");
    check(column?.style.width.endsWith("%"), "expected initial table measurement before waiting for fonts");
    await nextTurn();
    column.style.width = "1px";
    const reason = new Error("cancel with fonts pending");
    controller.abort(reason);
    await expectAbort(work, reason, "prepare with fonts pending");
    fontGate.resolve(document.fonts);
    await nextTurn();
    check(column.style.width === "1px", "cancelled preparation still performed final layout");
  } finally {
    delete document.fonts.ready;
    root.remove();
  }
}

window.runStaticChecks = async () => {
  const snapshot = await projectSnapshot();
  checkTablePreferences(snapshot);
  await checkReady(snapshot);
  await checkPluginCancellation(snapshot, "prepare");
  await checkPluginCancellation(snapshot, "refreshDiagrams");
  await checkFontCancellation(snapshot);
  return [
    "Worker/Wasm projection, semantic table, quoted KaTeX, syntax highlighting, plugin fallback and pending image",
    "static tables reuse sparse, proportional widths and ignore malformed preferences",
    "prepare aborts promptly and can be retried",
    "refreshDiagrams aborts promptly without applying late output",
    "pending fonts do not delay abort or cause late layout",
  ];
};
