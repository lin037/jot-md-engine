import { demoMessages } from "./i18n.js";
import type { ExportNode } from "../../export-lab/project.js";
import { staticTableColumns } from "../../../packages/editor/src/components/table/adapters/static.js";

type Widths = readonly number[];
export type ReadTableWidths = (start: number) => Widths | undefined;
interface PrintTable {
  element: HTMLTableElement;
  columns: ReturnType<typeof staticTableColumns>;
  model: NonNullable<ExportNode["table"]>;
  count: number;
  widths: Widths;
  custom?: Widths;
}

/** Bind once per mounted snapshot. Edits to print widths never change the Markdown or editor. */
export function bindExportLayout(paper: HTMLElement, readWidths: ReadTableWidths, signal: AbortSignal, overrides: Map<number, Widths>) {
  const tables: PrintTable[] = [];
  const controls = document.querySelector<HTMLElement>("#export-widths")!;
  const list = controls.querySelector<HTMLElement>("#width-list")!;
  const pages = controls.querySelector<HTMLElement>("#width-pages")!;
  const [back, forward] = pages.querySelectorAll("button");
  const pageSize = 8;
  let pageIndex = 0;
  const rows = new Map<PrintTable, { track: HTMLElement; reset: HTMLButtonElement }>();
  const previous = document.querySelector<HTMLButtonElement>("#previous-page")!;
  const next = document.querySelector<HTMLButtonElement>("#next-page")!;
  const counter = document.querySelector<HTMLOutputElement>("#export-page")!;
  const adjustable: PrintTable[] = [];
  const vertical = () => paper.hasAttribute("data-spanning");
  const flow = () => paper.querySelector<HTMLElement>(vertical() ? ".draft-body" : ".print");
  let mounted = false;
  let current = 0;
  let frame = 0;
  const pending = new Set<PrintTable>();
  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const table of pending) table.columns.apply(table.widths);
    pending.clear();
    showPage(current);
  }
  function stride(section: HTMLElement) {
    if (vertical()) return section.clientHeight;
    const style = getComputedStyle(section);
    return parseFloat(style.width) + parseFloat(style.columnGap);
  }
  function showPage(page: number) {
    const section = flow();
    if (!section || !section.clientWidth) return;
    const step = stride(section);
    if (!step) return;
    const overflow = vertical() ? section.scrollHeight - section.clientHeight : section.scrollWidth - section.clientWidth;
    const pages = Math.ceil((overflow - 1) / step) + 1;
    current = Math.max(0, Math.min(page, pages - 1));
    if (vertical()) section.scrollTop = current * step;
    else section.scrollLeft = current * step;
    previous.disabled = current === 0;
    next.disabled = current >= pages - 1;
    counter.value = `${current + 1} / ${pages}`;
  }
  previous.addEventListener("click", () => showPage(current - 1), { signal });
  next.addEventListener("click", () => showPage(current + 1), { signal });

  const total = (widths: Widths) => widths.reduce((sum, width) => sum + width, 0);
  const label = (table: PrintTable, i: number) =>
    table.element.rows[0]?.cells[i]?.textContent?.trim().slice(0, 32) || String(i + 1);

  function paint(table: PrintTable) {
    const row = rows.get(table);
    if (!row) return;
    const { track, reset } = row;
    reset.disabled = !table.custom;
    const sum = total(table.widths);
    let position = 0;
    table.widths.forEach((width, i) => {
      const part = track.children[i] as HTMLElement;
      const percent = width * 100 / sum;
      part.style.width = percent + "%";
      const share = Math.round(percent) + "%";
      part.firstElementChild!.textContent = share;
      part.title = label(table, i) + " · " + share;
      const handle = part.querySelector("button");
      if (!handle) return;
      handle.setAttribute("aria-valuemin", String(Math.floor(position)));
      position += percent;
      handle.setAttribute("aria-valuenow", String(Math.round(position)));
      handle.setAttribute("aria-valuetext", part.title + " / " + label(table, i + 1) + " · " +
        Math.round(table.widths[i + 1]! * 100 / sum) + "%");
      handle.setAttribute("aria-valuemax", String(Math.ceil(position + table.widths[i + 1]! * 100 / sum)));
    });
  }
  function adjust(table: PrintTable, index: number, delta: number) {
    const widths = [...table.widths];
    const sum = widths[index]! + widths[index + 1]!;
    const minimum = Math.min(sum / 2, total(widths) * parseFloat(getComputedStyle(table.element).fontSize) * 2 /
      Math.max(1, table.element.clientWidth));
    widths[index] = Math.max(minimum, Math.min(sum - minimum, widths[index]! + delta));
    widths[index + 1] = sum - widths[index]!;
    table.widths = table.custom = widths;
    overrides.set(table.model.start, widths);
    table.model.widths = widths;
    paint(table);
    pending.add(table);
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function bindHandle(handle: HTMLElement, table: PrintTable, index: number, bar: boolean) {
    handle.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (bar) locate(table);
      else {
        if (!rows.has(table)) showTracks(Math.floor(adjustable.indexOf(table) / pageSize));
        const track = rows.get(table)?.track;
        if (track) {
          const bounds = list.getBoundingClientRect();
          const rect = track.getBoundingClientRect();
          if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
            list.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
          }
        }
      }
      const start = event.clientX;
      const before = table.custom;
      const initial = table.widths[index]!;
      const width = (bar ? rows.get(table)!.track : table.element).getBoundingClientRect().width;
      if (!width) return;
      const scale = total(table.widths) / width;
      handle.setPointerCapture(event.pointerId);
      handle.onpointermove = move => adjust(table, index, initial + (move.clientX - start) * scale - table.widths[index]!);
      handle.onpointerup = flush;
      handle.onpointercancel = () => {
        if (before) overrides.set(table.model.start, before);
        else overrides.delete(table.model.start);
        restore(table);
      };
      handle.onlostpointercapture = () => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      };
    };
    if (bar) handle.onkeydown = event => {
      const step = total(table.widths) * (event.shiftKey ? .05 : .01);
      const delta = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step,
        Home: -Infinity, End: Infinity }[event.key];
      if (delta === undefined) return;
      event.preventDefault();
      locate(table);
      adjust(table, index, delta);
    };
  }
  function appendTrack(table: PrintTable, number: number) {
    const row = document.createElement("div");
    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "width-title";
    jump.textContent = number + " · " + label(table, 0) + " / " + label(table, 1);
    jump.title = jump.textContent;
    jump.onclick = () => locate(table);
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "width-reset";
    reset.dataset["i18n"] = "printReset";
    reset.textContent = demoMessages(document.documentElement.lang).printReset;
    reset.onclick = () => {
      overrides.delete(table.model.start);
      restore(table);
      locate(table);
    };
    const track = document.createElement("div");
    track.className = "width-track";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", jump.textContent);
    row.append(jump, reset, track);
    rows.set(table, { track, reset });
    for (let i = 0; i < table.count; i++) {
      const part = document.createElement("div");
      part.append(document.createElement("span"));
      if (i + 1 < table.count) {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.setAttribute("role", "slider");
        handle.title = label(table, i) + " ↔ " + label(table, i + 1);
        handle.setAttribute("aria-label", handle.title);
        bindHandle(handle, table, i, true);
        part.append(handle);
      }
      track.append(part);
    }
    list.append(row);
    paint(table);
  }
  function showTracks(index: number) {
    pageIndex = index;
    const start = index * pageSize;
    list.replaceChildren();
    rows.clear();
    for (const [i, table] of adjustable.slice(start, start + pageSize).entries()) {
      appendTrack(table, start + i + 1);
    }
    list.scrollTop = 0;
    back!.disabled = index === 0;
    forward!.disabled = start + pageSize >= adjustable.length;
    pages.querySelector("output")!.value = (index + 1) + " / " + Math.ceil(adjustable.length / pageSize);
  }
  back!.addEventListener("click", () => showTracks(pageIndex - 1), { signal });
  forward!.addEventListener("click", () => showTracks(pageIndex + 1), { signal });

  function locate(table: PrintTable) {
    const section = flow();
    const rect = table.element.getClientRects()[0];
    if (section && rect) {
      const scale = paper.getBoundingClientRect().width / paper.offsetWidth;
      const bounds = section.getBoundingClientRect();
      const offset = vertical() ? (rect.top - bounds.top) / scale + section.scrollTop
        : (rect.left - bounds.left) / scale + section.scrollLeft;
      showPage(Math.floor((offset + 1) / stride(section)));
    }
  }

  function restore(table: PrintTable) {
    pending.delete(table);
    measure(table);
    apply(table);
    showPage(current);
  }
  function measure(table: PrintTable) {
    const custom = overrides.get(table.model.start);
    if (custom?.length === table.count) table.custom = custom;
    else delete table.custom;
    const widths = readWidths(table.model.start);
    table.widths = table.custom ?? (widths?.length === table.count ? widths : table.columns.measure())
      ?? Array<number>(table.count).fill(1);
  }
  function apply(table: PrintTable) {
    table.model.widths = table.widths;
    table.columns.apply(table.widths);
    paint(table);
  }
  function reflow() {
    if (!mounted || signal.aborted) return;
    cancelAnimationFrame(frame);
    frame = 0;
    pending.clear();
    tables.forEach(measure);
    tables.forEach(apply);
    showPage(current);
  }
  function mount() {
    for (const table of tables) {
      if (table.count < 2 || !table.element.rows[0]) continue;
      adjustable.push(table);
      for (let index = 0; index + 1 < table.count; index++) {
        const handle = document.createElement("span");
        handle.className = "print-divider";
        bindHandle(handle, table, index, false);
        table.element.rows[0].cells[index]?.append(handle);
      }
    }
    controls.hidden = !adjustable.length;
    controls.querySelector("#width-count")!.textContent = String(adjustable.length);
    pages.hidden = adjustable.length <= pageSize;
    mounted = true;
    reflow();
    if (adjustable.length) showTracks(0);
  }
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    controls.hidden = true;
    rows.clear();
    list.replaceChildren();
  }, { once: true });
  return {
    add(node: ExportNode, element: HTMLTableElement) {
      const count = node.align?.length ?? 0;
      if (!count || !node.table) return;
      const columns = staticTableColumns(element, count, node.table.evidence);
      tables.push({ columns, element, model: node.table, count, widths: [] });
    },
    mount, reflow,
    widths: () => tables.map(table => table.widths),
  };
}
