import { EditorDocumentSession } from "../../packages/editor/src/adapter/session.js";
import {
  booleanAttribute, imagePresentation, listLevelFromIndentColumns, numberAttribute, sanitizeUrl, stringAttribute, stringsAttribute,
} from "../../packages/editor/src/components/common/dom-renderer.js";
import type { DocumentId, RenderNode, TextRange } from "../../packages/editor-protocol/src/index.js";
import { projectedSource } from "../../packages/editor/src/components/common/projected-source.js";
import { tableLayoutEvidenceFromNode, type TableLayoutEvidence } from "../../packages/editor/src/components/table/layout.js";

export interface ExportNode {
  table?: { start: number; evidence: TableLayoutEvidence | undefined; widths?: readonly number[] };
  kind: string;
  children?: ExportNode[];
  text?: string;
  line?: number;
  level?: number;
  label?: string;
  url?: string;
  width?: number;
  header?: boolean;
  align?: readonly string[];
  asset?: string;
}

export interface ExportOptions {
  width: number;
  height: number;
  margins: { top: number; right: number; bottom: number; left: number };
  columns: number;
  gutter: number;
  font: string[];
  fontSize: number;
  lineSpacing: number;
  headingScale: number;
  imageScale: number;
  longWidth: number;
  ppi: number;
  pageBreakBefore: number[];
  columnBreakBefore: number[];
  spanBefore: number[];
}

/** Fold only clearly labelled captions into the preceding standalone figure. */
export function groupExportFigures(nodes: ExportNode[], options: ExportOptions): ExportNode[] {
  const breaks = new Set([...options.pageBreakBefore, ...options.columnBreakBefore, ...options.spanBefore]);
  const text = (node: ExportNode): string => node.text ?? node.children?.map(text).join("") ?? "";
  function groupSiblings(siblings: ExportNode[]): ExportNode[] {
    const result: ExportNode[] = [];
    for (let index = 0; index < siblings.length; index++) {
      const node = siblings[index]!;
      const child = node.children?.[0];
      const image = node.kind === "paragraph" && node.children?.length === 1 && child?.kind === "image"
        ? child : undefined;
      const diagram = node.kind === "fenced-code" && node.label?.toLowerCase() === "mermaid" ? node : undefined;
      const media = image ?? diagram;
      if (!media) {
        const children = node.children;
        if (children && (node.kind === "block-quote" || node.kind === "list-item")) {
          result.push({ ...node, children: groupSiblings(children) });
        } else {
          result.push(node);
        }
        continue;
      }
      const next = siblings[index + 1];
      const caption = next?.kind === "paragraph" && !breaks.has(next.line ?? 0) &&
        /^(?:图\s*[\p{Nd}一二三四五六七八九十]+|fig(?:ure)?\.?\s+\d[\d.-]*|图注)\s*[:：]/iu.test(text(next).trimStart())
        ? next : undefined;
      result.push({
        kind: "figure",
        ...(node.line === undefined ? {} : { line: node.line }),
        children: caption ? [media, caption] : [media],
      });
      if (caption) index++;
    }
    return result;
  }
  return groupSiblings(nodes);
}

export async function projectDocument(
  source: string,
  worker: Worker,
  signal = AbortSignal.timeout(25_000),
): Promise<ExportNode[]> {
  const session = new EditorDocumentSession({
    endpoint: worker,
    documentId: "document-export" as DocumentId,
    generation: 1,
    source,
    mode: "preview",
    syntaxProfile: {
      id: "default", version: 1, enabledExtensions: [
        { id: "commonmark-fence-language", version: "1.0.0" },
        { id: "html-inline", version: "1.0.0" },
      ],
    },
  });
  let unsubscribe: (() => void) | undefined;
  const cancel = () => session.dispose();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    await session.open({ visibleRanges: [] });
    if (session.adapter.analysis?.state !== "complete") {
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        if (signal.aborted) { abort(); return; }
        signal.addEventListener("abort", abort, { once: true });
        unsubscribe = session.subscribe(effect => {
          if (effect.analysis?.state === "complete" || session.adapter.analysis?.state === "complete") {
            signal.removeEventListener("abort", abort);
            resolve();
          } else if (effect.analysis?.state === "failed" || effect.analysis?.state === "cancelled") {
            signal.removeEventListener("abort", abort);
            reject(new Error("The export snapshot could not be analyzed"));
          }
        });
      });
    }
    const confirmed = session.adapter.text.text;
    const slice = (range: TextRange) => confirmed.slice(Number(range.from), Number(range.to));
    function convert(node: RenderNode): ExportNode {
      const children = node.content.type === "structured" ? node.content.children.map(convert) : [];
      const value = (): string => projectedSource(node, slice);
      switch (node.kind) {
        case "heading": return { kind: node.kind, level: numberAttribute(node, "level") ?? 1, children };
        case "table": return {
          kind: node.kind, align: stringsAttribute(node, "alignments"), children,
          table: { start: Number(node.sourceRange.from), evidence: tableLayoutEvidenceFromNode(node) },
        };
        case "table-row": return { kind: node.kind, header: booleanAttribute(node, "header") === true, children };
        case "list-item": {
          const number = numberAttribute(node, "number");
          const label = number === undefined ? "•" : number + (stringAttribute(node, "delimiter") ?? ".");
          const level = listLevelFromIndentColumns(numberAttribute(node, "indentColumns") ?? 0);
          return { kind: node.kind, label, level, children };
        }
        case "link": {
          const url = stringAttribute(node, "destination") ?? "";
          return { kind: node.kind, url: sanitizeUrl(url) ?? "", children };
        }
        case "image": {
          const presentation = imagePresentation(node, undefined);
          const width = presentation.width?.endsWith("px") ? Number.parseFloat(presentation.width) : undefined;
          return { kind: node.kind, url: stringAttribute(node, "destination") ?? "",
            label: stringAttribute(node, "alt") ?? "", ...(width === undefined ? {} : { width }) };
        }
        case "fenced-code":
          return { kind: node.kind, label: stringAttribute(node, "language") ?? "", text: value().replace(/\n$/u, "") };
        case "inline-code":
        case "inline-math":
        case "math-block":
        case "escaped-text":
        case "text":
          return { kind: node.kind, text: value() };
        case "task-marker":
          return { kind: node.kind, label: booleanAttribute(node, "checked") ? "☑" : "☐" };
        default:
          if (node.content.type === "deferred") throw new Error(`Incomplete export projection at ${node.kind}`);
          return { kind: node.kind, ...(children.length === 0 ? {} : { children }) };
      }
    }
    const nodes: ExportNode[] = [];
    let sourceOffset = 0;
    let sourceLine = 1;
    let from = 0;
    let total = 1;
    while (from < total) {
      signal.throwIfAborted();
      const effect = await session.projectRoot(from, from + 128, 96);
      const op = effect.renderPatch?.operations.find(op => op.parentId === "0" && op.axis === "syntax-children");
      if (op === undefined) throw new Error("Engine did not return the requested export projection");
      for (const root of op.inserted) {
        while (sourceOffset < Number(root.sourceRange.from)) {
          if (confirmed.charCodeAt(sourceOffset++) === 10) sourceLine++;
        }
        if (root.kind === "blank-line") continue;
        nodes.push({ ...convert(root), line: sourceLine });
      }
      total = op.totalChildren;
      from += op.inserted.length;
      if (op.inserted.length === 0 && from < total) throw new Error("Incomplete root export projection");
    }
    return nodes;
  } finally {
    signal.removeEventListener("abort", cancel);
    unsubscribe?.();
    session.dispose();
    worker.terminate();
  }
}
