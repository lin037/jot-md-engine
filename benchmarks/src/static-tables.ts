import type { DocumentId } from "@jot-md/editor-protocol";
import { EditorDocumentSession } from "../../packages/editor/src/adapter/index.js";
import { StaticDocumentRenderer } from "../../packages/editor/src/render/index.js";

/** Measure mounted print geometry, excluding Worker startup and Markdown projection. */
export async function staticTables(root: HTMLElement, source: string) {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const session = new EditorDocumentSession({
    endpoint: worker, documentId: "static-tables" as DocumentId, source, generation: 1, mode: "preview",
    syntaxProfile: { id: "default", version: 1, enabledExtensions: [] },
  });
  try {
    await session.open({ visibleRanges: [] });
    const state = session.adapter.analysis?.state;
    if (state === "failed" || state === "cancelled") throw new Error(state);
    if (state !== "complete") {
      await new Promise<void>((resolve, reject) => {
        const stop = session.subscribe(({ analysis }) => {
          if (!analysis || !["complete", "failed", "cancelled"].includes(analysis.state)) return;
          stop();
          if (analysis.state === "complete") resolve();
          else reject(new Error(analysis.state));
        });
      });
    }
    const { renderPatch } = await session.projectRoot(0, 512, 12);
    const projection = renderPatch?.operations.find(op => op.parentId === "0" && op.axis === "syntax-children");
    if (!projection || projection.inserted.length !== projection.totalChildren) throw Error("Incomplete projection");
    const page = document.createElement("article");
    const renderer = new StaticDocumentRenderer({ root: page, source });
    for (const node of projection.inserted) page.append(renderer.mount(node));
    root.replaceChildren(page);
    const tables = page.querySelectorAll("table");
    if (!tables.length) throw Error("Missing static tables");
    const measure = () => {
      const start = performance.now();
      renderer.layout();
      void page.offsetHeight;
      return performance.now() - start;
    };
    const layoutMs = measure();
    const repeatMs = measure();
    page.style.width = "66%";
    const resizeMs = measure();
    for (const table of tables) {
      const [label, body] = table.rows[0]!.cells;
      if (!label || !body || body.clientWidth <= label.clientWidth ||
          Math.abs(table.offsetWidth - page.clientWidth) > 1) throw Error("Incorrect table geometry");
    }
    return { tables: tables.length, layoutMs, repeatMs, resizeMs };
  } finally {
    session.dispose();
    worker.terminate();
    root.replaceChildren();
  }
}
