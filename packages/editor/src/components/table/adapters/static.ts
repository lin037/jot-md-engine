import { booleanAttribute, stringAttribute } from "../../common/dom-renderer.js";
import type { ComponentStaticAdapter } from "../../contracts.js";
import type { TableComponentModel } from "../model.js";
import { readWidthPreference, type TableWidthPreference } from "../width-preferences.js";
import { resolveTableColumnWidths, type TableLayoutEvidence } from "../layout.js";

export const tableStaticAdapter: ComponentStaticAdapter<TableComponentModel> = {
  mount(model, context) {
    if (model.kind !== "table") throw new Error(`Unexpected table child outside a table: ${model.kind}`);
    const table = context.document.createElement("table");
    const { content } = model.node;
    if (content.type !== "structured" || content.children.length !== model.node.childCount) {
      throw new Error("Incomplete static table projection");
    }
    const key = context.table?.resolveTableKey({
      runtimeId: model.id, columnCount: model.columnCount, sourceRange: model.sourceRange,
    })?.trim();
    const saved = key ? readWidthPreference(context.table?.widthStorage, key, model.columnCount) : undefined;
    const columns = staticTableColumns(table, model.columnCount, model.layoutEvidence, saved);
    const body = table.createTBody();
    for (const row of content.children) {
      if (row.kind !== "table-row" || row.content.type !== "structured") throw new Error("Incomplete static table row");
      const header = booleanAttribute(row, "header") === true;
      const tr = (header ? table.createTHead() : body).insertRow();
      for (const cell of row.content.children) {
        if (cell.kind !== "table-cell" || cell.content.type !== "structured") throw new Error("Incomplete static table cell");
        const td = context.document.createElement(header ? "th" : "td");
        if (header) td.setAttribute("scope", "col");
        const alignment = stringAttribute(cell, "alignment");
        if (alignment === "left" || alignment === "right" || alignment === "center") td.style.textAlign = alignment;
        for (const child of cell.content.children) td.append(context.mount(child));
        tr.append(td);
      }
    }
    context.onLayout(() => {
      const widths = columns.measure();
      return widths && (() => columns.apply(widths));
    });
    return table;
  },
};

const measures = new WeakMap<Document, CanvasRenderingContext2D>();

/** A fixed colgroup keeps the same proportions across print fragments and paper sizes. */
export function staticTableColumns(
  table: HTMLTableElement, count: number, evidence?: TableLayoutEvidence, saved?: TableWidthPreference,
) {
  const group = table.ownerDocument.createElement("colgroup");
  const columns = Array.from({ length: count }, () => table.ownerDocument.createElement("col"));
  group.append(...columns);
  table.prepend(group);
  table.style.tableLayout = "fixed";
  table.style.width = "100%";
  let available = 0;
  return {
    measure() {
      available = table.clientWidth;
      if (!available || !count) return;
      const style = getComputedStyle(table);
      const doc = table.ownerDocument;
      let canvas = measures.get(doc);
      if (!canvas) {
        canvas = doc.createElement("canvas").getContext("2d") ?? undefined;
        if (!canvas) return;
        measures.set(doc, canvas);
      }
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const character = canvas.measureText("00000000").width / 8;
      const cell = table.rows[0]?.cells[0];
      const spacing = cell ? getComputedStyle(cell) : undefined;
      const padding = spacing ? parseFloat(spacing.paddingLeft) + parseFloat(spacing.paddingRight) : 0;
      const minimum = Array.from({ length: count }, (_, index) => {
        const token = evidence?.maxUnbreakableColumns?.[index] ?? 1;
        // Keeping a short identifier or number intact is useful even on narrow paper.
        return Math.min(token, 14) * character + padding;
      });
      const minColumnWidth = Math.max(1, 2 * character + padding);
      const preferred = minimum.map((width, index) => Math.max(width,
        Math.min(40, evidence?.maxDisplayColumns?.[index] ?? 1) * character + padding));
      return resolveTableColumnWidths(preferred, available,
        { mode: "adaptive", minColumnWidth }, minimum, evidence, saved);
    },
    apply(widths: readonly number[]) {
      if (widths.length !== count || !widths.every(width => Number.isFinite(width) && width > 0)) return;
      const total = widths.reduce((sum, width) => sum + width, 0);
      table.toggleAttribute("data-jot-table-tight", available > 0 && total > available + 1);
      columns.forEach((column, index) => { column.style.width = `${100 * widths[index]! / total}%`; });
    },
  };
}
