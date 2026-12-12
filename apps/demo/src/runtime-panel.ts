import type { MarkdownEditor } from "../../../packages/editor/src/component/index.js";
import type { EditorOperationTrace } from "../../../packages/editor/src/observability/index.js";
import { stages, type ExportKind } from "./export-timing.js";
import { demoMessages, type DemoMessages } from "./i18n.js";

type ParseState =
  | { kind: "none" }
  | { kind: "pending" }
  | { kind: "instant" }
  | { kind: "ms"; value: number }
  | { kind: "failed"; code: string }
  | { kind: "cancelled" };

type RecentEntry = {
  kind: keyof DemoMessages["perfOps"];
  revision?: number;
  state: "done" | "pending" | "cancelled" | "failed";
  error?: string;
};

export function bindRuntimePanel(editor: MarkdownEditor, root: HTMLElement) {
  const logs = document.querySelector<HTMLOListElement>("#runtime-log")!;
  const confirmation = document.querySelector("#metric-confirm")!;
  const analysis = document.querySelector("#metric-parse")!;
  const plan = document.querySelector("#metric-plan")!;
  const rows = document.querySelector("#metric-rows")!;
  const rowLabel = rows.parentElement!.querySelector("button")!;
  const heap = document.querySelector("#metric-heap")!;
  const wire = document.querySelector("#metric-wire")!;
  const nodes = document.querySelector("#metric-nodes")!;
  const blocks = document.querySelector("#metric-blocks")!;
  const trend = document.querySelector("#latency-bars")!;
  const count = document.querySelector("#latency-count")!;
  const stats = document.querySelector("#latency-stats")!;
  const samples: number[] = [];
  const sampleLimit = 32;
  let trendDirty = true;
  let roundTrip: number | undefined;
  let blockCounts = "—";
  const recent = new Map<string, RecentEntry>();
  let confirmMs: number | undefined;
  let latestRevision = -1;
  let parseState: ParseState = { kind: "none" };
  let pendingParse: { revision: number; confirmedAt: number } | undefined;
  let timer: number | undefined;
  let dirty = true;
  let panelVisible = false;

  const metrics = document.querySelector(".performance-metrics")!;
  let activeHint: HTMLButtonElement | undefined;
  let pinned = false;
  function showHint(button?: HTMLButtonElement): void {
    activeHint?.setAttribute("aria-expanded", "false");
    activeHint = button;
    button?.setAttribute("aria-expanded", "true");
    pinned = false;
  }
  const hints = new AbortController();
  for (const trigger of metrics.querySelectorAll<HTMLButtonElement>("dt button")) {
    const term = trigger.parentElement!;
    term.addEventListener("pointerenter", event => {
      if (event.pointerType !== "touch" && !pinned) showHint(trigger);
    }, { signal: hints.signal });
    term.addEventListener("pointerleave", () => {
      if (!pinned && activeHint === trigger && !trigger.matches(":focus-visible")) showHint();
    }, { signal: hints.signal });
    trigger.addEventListener("focus", () => showHint(trigger), { signal: hints.signal });
    trigger.addEventListener("blur", () => showHint(), { signal: hints.signal });
    trigger.addEventListener("click", () => {
      if (activeHint === trigger && pinned) { showHint(); return; }
      showHint(trigger);
      pinned = true;
    }, { signal: hints.signal });
  }
  document.addEventListener("pointerdown", event => {
    if (activeHint && !activeHint.parentElement!.contains(event.target as Node)) showHint();
  }, { signal: hints.signal });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !activeHint) return;
    event.preventDefault();
    event.stopPropagation();
    showHint();
  }, { capture: true, signal: hints.signal });

  const unsubscribe = editor.events.subscribe(accept);
  const unsubscribeAnalysis = editor.subscribe(effect => {
    if (effect.documentPatch !== undefined) {
      pendingParse = { revision: Number(effect.documentPatch.revision), confirmedAt: performance.now() };
    }
    const syntax = effect.analysisUpdate?.syntax ?? effect.documentPatch?.syntax;
    if (syntax) blockCounts = syntax.changedBlocks.toLocaleString() + " / " + syntax.totalBlocks.toLocaleString();
    else if (effect.documentPatch) blockCounts = "—";
    const current = effect.analysis;
    if (current === undefined || current.targetRevision !== editor.session.adapter.revision) return;
    // 打开文档只有初始版本。第一笔编辑确认之前，两项编辑耗时都留空。
    if (!pendingParse || pendingParse.revision !== Number(current.targetRevision)) return;
    if (current.state === "pending") {
      parseState = { kind: "pending" };
      return;
    }
    if (current.state === "failed") {
      parseState = { kind: "failed", code: current.failure.code };
    } else if (current.state === "cancelled") {
      parseState = { kind: "cancelled" };
    } else {
      parseState = effect.documentPatch === undefined
        ? { kind: "ms", value: performance.now() - pendingParse.confirmedAt }
        : { kind: "instant" };
    }
    pendingParse = undefined;
  });
  const stopLocale = editor.i18n.subscribe(() => {
    trendDirty = dirty = true;
    if (panelVisible) { renderExportTimings(); render(); }
  });

  function accept(operation: EditorOperationTrace): void {
    if (operation.kind === "projection" && !operation.error) return;
    const committed = operation.kind === "transaction" ? lastDocumentStage(operation) : undefined;
    // A transaction is re-emitted when its analysis and render stages arrive.
    const revision = operation.revision ?? operation.analysis?.targetRevision;
    if (committed !== undefined && revision !== undefined && Number(revision) > latestRevision) {
      latestRevision = Number(revision);
      confirmMs = committed.elapsedMs;
      roundTrip = operation.metrics.protocolRoundTripMs;
      samples.push(confirmMs);
      if (samples.length > sampleLimit) samples.shift();
      trendDirty = true;
    }
    const job = operation.kind === "analysis" ? operation.analysis : undefined;
    if (operation.status === "pending" && job === undefined) return;
    const state: RecentEntry["state"] = operation.error ? "failed"
      : job?.state === "failed" ? "failed"
      : job?.state === "cancelled" ? "cancelled"
      : job?.state === "pending" ? "pending"
      : "done";
    const error = operation.error ?? (job?.state === "failed" ? job.failure.code : undefined);
    const key = job === undefined ? operation.id : `analysis:${job.analysisId}`;
    recent.delete(key);
    recent.set(key, {
      kind: operation.kind,
      ...(revision === undefined ? {} : { revision: Number(revision) }),
      state,
      ...(error === undefined ? {} : { error }),
    });
    if (recent.size > 12) recent.delete(recent.keys().next().value!);
    dirty = true;
  }

  function formatParseState(messages: DemoMessages): string {
    switch (parseState.kind) {
      case "none": return "—";
      case "pending": return messages.perfParsePending;
      case "instant": return messages.perfParseInstant;
      case "ms": return milliseconds(parseState.value);
      case "failed": return messages.perfParseFailed(parseState.code);
      case "cancelled": return messages.perfParseCancelled;
    }
  }

  function formatRecentEntry(entry: RecentEntry, messages: DemoMessages): string {
    const name = messages.perfOps[entry.kind];
    const version = entry.revision === undefined ? "" : ` · ${messages.perfRevision(entry.revision)}`;
    const state = entry.error ?? (entry.state === "failed" ? "Error" : messages.perfStates[entry.state]);
    return `${name}${version} · ${state}`;
  }

  // Export and performance share the inspector, so read the latest data only on entry.
  function renderExportTimings() {
    const root = document.querySelector("#export-timings")!;
    root.replaceChildren();
    const labels = demoMessages(editor.i18n.locale).perfExport;
    for (const kind of Object.keys(stages) as ExportKind[]) {
      const entry = performance.getEntriesByName("jot.export." + kind, "measure").at(-1) as PerformanceMeasure | undefined;
      if (!entry?.detail) continue;
      const section = document.createElement("details");
      section.open = kind === "pdf";
      const title = document.createElement("summary");
      title.textContent = labels[kind] + " · " + milliseconds(entry.duration);
      section.append(title);
      for (const key of stages[kind]) {
        const value = entry.detail[key];
        const row = document.createElement("div");
        const bar = document.createElement("span");
        bar.style.setProperty("--share", Math.min(100, value * 100 / (entry.duration || 1)) + "%");
        row.append(labels[key], bar, milliseconds(value));
        section.append(row);
      }
      root.append(section);
    }
  }

  function renderTrend(messages: DemoMessages) {
    trendDirty = false;
    count.textContent = samples.length ? samples.length + " / " + sampleLimit : "";
    if (!samples.length) {
      trend.replaceChildren();
      stats.textContent = messages.perfEmpty;
      return;
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const peak = sorted[sorted.length - 1]!;
    trend.replaceChildren(...samples.map(value => {
      const bar = document.createElement("span");
      bar.title = milliseconds(value);
      bar.style.height = value / (peak || 1) * 100 + "%";
      return bar;
    }));
    stats.replaceChildren(...[50, 95, 100].map(percentile => {
      const stat = document.createElement("span");
      const value = sorted[Math.ceil(sorted.length * percentile / 100) - 1];
      stat.textContent = "P" + percentile + " " + milliseconds(value);
      return stat;
    }));
  }

  function render(): void {
    const messages = demoMessages(editor.i18n.locale);
    if (trendDirty) renderTrend(messages);
    wire.textContent = milliseconds(roundTrip);
    blocks.textContent = blockCounts;
    confirmation.textContent = milliseconds(confirmMs);
    analysis.textContent = formatParseState(messages);
    const snapshot = editor.livePreview.snapshot;
    nodes.textContent = snapshot.enabled ? String(snapshot.projectedNodes) : "—";
    plan.textContent = snapshot.enabled && snapshot.projectedNodes > 0 ? milliseconds(snapshot.planDurationMs) : "—";
    const view = editor.input.view;
    const previewOnly = editor.mode === "preview" || editor.mode === "pretext";
    rowLabel.textContent = previewOnly ? messages.perfRowsPreviewLabel : messages.perfRowsLabel;
    rows.textContent = previewOnly
      ? String(root.querySelectorAll(".jot-editor-content > [data-jot-virtual-index]").length)
      : `${view.contentDOM.querySelectorAll(".cm-line").length} / ${view.state.doc.lines.toLocaleString()}`;
    const memory = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
    heap.textContent = memory === undefined ? messages.perfHeapUnavailable : `${(memory / 1048576).toFixed(1)} MiB`;
    if (dirty) {
      const items = Array.from(recent.values()).reverse().map(entry => {
        const item = document.createElement("li");
        item.textContent = formatRecentEntry(entry, messages);
        return item;
      });
      logs.replaceChildren(...items);
      dirty = false;
    }
  }

  function setVisible(visible: boolean): void {
    panelVisible = visible;
    window.clearInterval(timer);
    timer = undefined;
    if (!visible) showHint();
    if (visible && !document.hidden) {
      renderExportTimings();
      render();
      timer = window.setInterval(render, 350);
    }
  }

  document.addEventListener("visibilitychange", () => setVisible(panelVisible), { signal: hints.signal });

  return {
    setVisible,
    dispose() {
      setVisible(false);
      hints.abort();
      unsubscribe();
      unsubscribeAnalysis();
      stopLocale();
    },
  };
}

function lastDocumentStage(operation: EditorOperationTrace) {
  for (let index = operation.stages.length - 1; index >= 0; index--) {
    const stage = operation.stages[index];
    if (stage?.kind === "document") return stage;
  }
}

function milliseconds(value: number | undefined): string {
  return value === undefined ? "—" : `${value.toFixed(1)} ms`;
}
