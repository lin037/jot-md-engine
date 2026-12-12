import { addFont, editorFont, systemFont } from "./fonts.js";
import type { DocumentId } from "../../../packages/editor-protocol/src/index.js";
import { MarkdownEditor, createHeadingFoldPlugin,
  type MarkdownEditorMode } from "../../../packages/editor/src/component/index.js";
import { createLazyKaTeXRenderer } from "../../../packages/editor/src/components/math/lazy-katex.js";
import type { TableWidthPreference } from "../../../packages/editor/src/components/table/public.js";
import { displayShortcut } from "../../../packages/editor/src/component/shortcut-settings.js";
import { createMermaidPlugin } from "../../../packages/editor/src/plugins/mermaid.js";
import { createToolbarPlugin } from "../../../packages/editor/src/plugins/toolbar.js";
import { sanitizeUrl } from "../../../packages/editor/src/components/common/dom-renderer.js";
import logo from "../../../docs/assets/jot.svg?url";
import { bindRuntimePanel } from "./runtime-panel.js";
import { sample } from "./sample.js";
import { bindShortcuts } from "./shortcuts.js";
import { bindStyleLab } from "./style-lab.js";
import { adaptiveFlowcharts } from "./mermaid-loader.js";
import { applyDemoDomTranslations, demoMessages, editorTranslations, resolveDemoLocale } from "./i18n.js";
import "katex/dist/katex.min.css";
import "./style.css";

document.querySelector<HTMLImageElement>("#brand-logo")!.src = logo;
document.querySelector<HTMLLinkElement>("#app-icon")!.href = logo;

const root = document.querySelector<HTMLElement>("#editor-root")!;
const mode = document.querySelector<HTMLSelectElement>("#mode")!;
const locale = document.querySelector<HTMLSelectElement>("#editor-locale")!;
const localeStorageKey = "jot-demo.editor-locale";
try {
  const saved = localStorage.getItem(localeStorageKey);
  if (saved === "zh-CN" || saved === "en" || saved === "zh-TW" || saved === "ja") locale.value = saved;
} catch { /* The selector also works without browser storage. */ }
const dataset = document.querySelector<HTMLSelectElement>("#sample")!;
const font = document.querySelector<HTMLSelectElement>("#font")!;
const theme = document.querySelector<HTMLButtonElement>("#theme")!;
const codeWrap = document.querySelector<HTMLSelectElement>("#code-wrap")!;
const fontSize = document.querySelector<HTMLInputElement>("#font-size")!;
const typewriter = document.querySelector<HTMLInputElement>("#typewriter")!;
const mermaid = document.querySelector<HTMLInputElement>("#mermaid")!;
const headingFold = document.querySelector<HTMLInputElement>("#heading-fold")!;
const editorToolbar = document.querySelector<HTMLInputElement>("#editor-toolbar")!;
const load = document.querySelector<HTMLButtonElement>("#load")!;
const insert = document.querySelector<HTMLButtonElement>("#insert")!;
const status = document.querySelector<HTMLElement>("#status")!;
const shortcutsButton = document.querySelector<HTMLButtonElement>("#open-shortcuts")!;
let textPending = false;
// The demo document lives for this page session. Keep binary data out of the Markdown.
const imageUrls = new Map<string, string>();
// Source mode has no grid of its own. Retain committed choices across view changes.
const manualTables = new Map<string, { preference: TableWidthPreference; widths: readonly number[] }>();
const desktopLink = document.querySelector<HTMLAnchorElement>(".desktop-link")!;
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const editor = new MarkdownEditor({
  root,
  mode: "live-preview",
  locale: locale.value,
  translations: editorTranslations,
  saveImage(file) {
    const destination = `./images/${imageUrls.size + 1}-${encodeURIComponent(file.name || "image")}`;
    imageUrls.set(destination, URL.createObjectURL(file));
    return { destination, alt: file.name || demoMessages(editor.i18n.locale).defaultImageAlt };
  },
  resolveImageSrc: destination => imageUrls.get(destination) ?? sanitizeUrl(destination, true),
  openShortcutSettings: () => shortcutsButton.click(),
  plugins: [
    createMermaidPlugin({
      enabled: true, ...adaptiveFlowcharts, theme: "base",
      themeVariables(host) {
        const style = getComputedStyle(host);
        const color = (name: string) => style.getPropertyValue(name).trim();
        return {
          darkMode: document.documentElement.dataset["theme"] === "dark",
          background: color("--paper"),
          primaryColor: color("--control-hover"),
          primaryTextColor: color("--ink"),
          primaryBorderColor: color("--accent"),
          secondaryColor: color("--quote"),
          tertiaryColor: color("--code"),
          textColor: color("--ink"),
          lineColor: color("--muted"),
          clusterBkg: color("--surround"),
          clusterBorder: color("--rule-strong"),
          edgeLabelBackground: color("--paper"),
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
        };
      },
    }),
    createHeadingFoldPlugin(),
    createToolbarPlugin({ enabled: editorToolbar.checked }),
  ],
  observability: { detail: "summary" },
  session: {
    endpoint: worker,
    documentId: "demo" as DocumentId,
    generation: 1,
    source: sample("article"),
    syntaxProfile: {
      id: "default", version: 1,
      enabledExtensions: [
        { id: "commonmark-fence-language", version: "1.0.0" },
        { id: "html-inline", version: "1.0.0" },
      ],
    },
  },
  input: {
    typewriter: typewriter.checked,
    onInputTransaction: () => {
      textPending = editor.value !== editor.confirmedValue;
      refreshExport?.();
      updateStatus();
    },
  },
  surface: {
    renderMath: createLazyKaTeXRenderer(),
    table: {
      mode: "adaptive",
      widthStorage: {
        load: id => manualTables.get(id)?.preference,
        save(id, preference) {
          const snapshot = editor.tableLayout(id);
          if (preference && snapshot) manualTables.set(id, { preference, widths: snapshot.widths });
          else manualTables.delete(id);
        },
      },
      onLayoutChange() {
        // A long printed table is not virtualized. Keep its reflow out of the drag loop.
        if (!refreshExport) return;
        clearTimeout(widthTimer);
        widthTimer = window.setTimeout(() => refreshExport?.(), 120);
      },
    },
  },
  theme: {
    colors: {
      background: "var(--paper)", text: "var(--ink)", muted: "var(--muted)",
      codeBackground: "var(--code)", link: "var(--accent)", quote: "var(--ink)",
      quoteBackground: "var(--quote)", quoteBorder: "var(--rule-strong)",
      searchMatch: "var(--match)", searchCurrent: "var(--match-current)",
      selection: "var(--selection)",
    },
    layout: {
      fontFamily: systemFont,
      fontSize: fontSize.valueAsNumber,
      metrics: {
        tableToolbarHeight: 32,
      },
    },
  },
  onError: reportError,
});
const disposeShortcuts = bindShortcuts(editor);
const disposeStyleLab = bindStyleLab(editor);
const runtime = bindRuntimePanel(editor, root);
const inspector = document.querySelector<HTMLElement>("#inspector")!;
const outlinePanel = document.querySelector<HTMLElement>("#outline-panel")!;
const outlineButton = document.querySelector<HTMLButtonElement>("#open-outline")!;
const stylePanel = document.querySelector<HTMLElement>("#style-panel")!;
const performancePanel = document.querySelector<HTMLElement>("#performance-panel")!;
const styleButton = document.querySelector<HTMLButtonElement>("#open-style")!;
const performanceButton = document.querySelector<HTMLButtonElement>("#open-performance")!;
const commandsButton = document.querySelector<HTMLButtonElement>("#open-commands")!;
const exportButton = document.querySelector<HTMLButtonElement>("#open-export")!;
const exportPanel = document.querySelector<HTMLElement>("#export-panel")!;
const documentSize = document.querySelector("#document-size")!;
let panel: "style" | "performance" | "outline" | "export" | undefined;
let exportJob: AbortController | undefined;
let widthTimer: number | undefined;
let refreshExport: (() => void) | undefined;
let outline: { dispose(): void } | undefined;
let editorOpened = false;

function currentMessages() {
  return demoMessages(editor.i18n.locale);
}

function syncThemeButtonLabel(): void {
  const dark = document.documentElement.dataset["theme"] === "dark";
  theme.dataset["i18n"] = dark ? "styleThemeLight" : "styleThemeDark";
  const messages = currentMessages();
  theme.textContent = dark ? messages.styleThemeLight : messages.styleThemeDark;
}

function syncInspectorTitle(): void {
  const messages = currentMessages();
  document.querySelector("#inspector-title")!.textContent = messages.panelTitles[panel ?? "style"];
}

function syncDemoLocale(): void {
  const resolved = resolveDemoLocale(editor.i18n.locale);
  const messages = demoMessages(resolved);
  applyDemoDomTranslations(messages, resolved);
  const home = location.pathname.startsWith("/jot-md-engine/") ? "../jotiva/" : "https://lin037.github.io/jotiva/";
  desktopLink.href = home + (resolved.startsWith("zh") ? "" : "en/");
  syncThemeButtonLabel();
  syncInspectorTitle();
  if (status.dataset["errorKey"] === "sampleLoadError") {
    status.textContent = messages.sampleLoadError;
  } else if (editorOpened) {
    updateStatus();
  } else if (!status.hasAttribute("data-error")) {
    status.dataset["state"] = "loading";
    status.textContent = messages.statusLoading;
  }
}

const stopDemoLocale = editor.i18n.subscribe(syncDemoLocale);
syncDemoLocale();

// Export uses a separate Worker whose node IDs belong to a different session.
function readTableWidths(start: number) {
  const { blocks } = editor.session.adapter;
  // Block ends are inclusive for cursor lookup. Probe just inside the table.
  const index = blocks.blockAt(start + 1);
  const block = index === undefined ? undefined : blocks.blocks[index];
  if (block?.kind !== "table" || block.sourceRange.from !== start || textPending) return;
  const snapshot = editor.tableLayout(block.id);
  if (snapshot?.pinnedColumns.length) return snapshot.widths;
  return manualTables.get(block.id)?.widths ?? snapshot?.widths;
}

function showPanel(next: typeof panel): void {
  const wasHidden = inspector.hidden;
  clearTimeout(widthTimer);
  exportJob?.abort();
  exportJob = undefined;
  refreshExport = undefined;
  panel = next;
  inspector.hidden = next === undefined;
  outlinePanel.hidden = next !== "outline";
  outlineButton.setAttribute("aria-expanded", String(next === "outline"));
  if (next === "outline") {
    void import("../../../packages/editor/src/plugins/outline.js").then(({ mountOutline }) => {
      if (panel !== "outline" || outline) return;
      outline = mountOutline(outlinePanel, editor);
      if (document.activeElement === outlinePanel) editor.executeCommand("focus.outline");
    }).catch(reportError);
  } else {
    outline?.dispose();
    outline = undefined;
  }
  stylePanel.hidden = next !== "style";
  performancePanel.hidden = next !== "performance";
  exportPanel.hidden = next !== "export";
  exportButton.setAttribute("aria-expanded", String(next === "export"));
  syncInspectorTitle();
  if (next === "export") {
    exportJob = new AbortController();
    const { signal } = exportJob;
    const exportStatus = exportPanel.querySelector<HTMLOutputElement>("#export-status")!;
    exportStatus.value = currentMessages().exportReading;
    void import("./export-preview.js").then(({ startExport }) => {
      if (!signal.aborted) refreshExport = startExport(() => editor.value, imageUrls, signal, readTableWidths, editor.i18n);
    }).catch((error: unknown) => {
      if (!signal.aborted) {
        exportStatus.value = currentMessages().exportStartFailed;
        console.error(error);
      }
    });
  }
  styleButton.setAttribute("aria-expanded", String(next === "style"));
  performanceButton.setAttribute("aria-expanded", String(next === "performance"));
  runtime.setVisible(next === "performance");
  // 纸面可能只平移而没有变宽，固定滚动条仍需重新读取位置。
  if (wasHidden !== inspector.hidden) void editor.invalidateLayout().catch(reportError);
}

editor.registerFocusTarget("focus.outline", root.closest<HTMLElement>(".app")!, () => {
  if (panel === "outline" && outline) return undefined;
  showPanel("outline");
  return outlinePanel;
});
outlineButton.addEventListener("click", () => showPanel(panel === "outline" ? undefined : "outline"));
styleButton.addEventListener("click", () => {
  showPanel(panel === "style" ? undefined : "style");
  if (panel === "style") font.focus();
});
performanceButton.addEventListener("click", () => {
  showPanel(panel === "performance" ? undefined : "performance");
  if (panel === "performance") document.querySelector<HTMLButtonElement>("#load-large")!.focus();
});
exportButton.addEventListener("click", () => showPanel(panel === "export" ? undefined : "export"));
function closePanel(): void {
  const triggers = { outline: outlineButton, performance: performanceButton, style: styleButton, export: exportButton };
  const trigger = triggers[panel ?? "style"];
  showPanel(undefined);
  trigger.focus();
}
document.querySelector("#close-inspector")!.addEventListener("click", closePanel);
inspector.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.preventDefault();
    closePanel();
  }
});
document.querySelector("#load-large")!.addEventListener("click", () => {
  dataset.value = "text";
  load.click();
});
commandsButton.addEventListener("click", () => editor.openCommandPalette());
const commandHint = commandsButton.querySelector("kbd")!;
function updateCommandHint(): void {
  const binding = editor.commands.shortcuts.find(shortcut => shortcut.command === "command.palette");
  commandHint.hidden = binding === undefined;
  commandHint.textContent = binding === undefined ? "" : displayShortcut(binding.key, editor.commands.shortcutPlatform === "mac");
}
const unsubscribeCommandHint = editor.commands.subscribe(updateCommandHint);
updateCommandHint();
editor.subscribe(effect => {
  // 只有文本提交才能改变已确认正文。后台解析和滚动时无需再次比较整份文本。
  if (effect.documentPatch) {
    textPending = editor.value !== editor.confirmedValue;
    refreshExport?.();
  }
  if (effect.documentPatch || effect.analysis) updateStatus();
});
locale.addEventListener("change", () => {
  editor.setLocale(locale.value);
  try {
    if (locale.value === "auto") localStorage.removeItem(localeStorageKey);
    else localStorage.setItem(localeStorageKey, locale.value);
  } catch { /* The current editor already has the selected language. */ }
});
let modeRequest = 0;
mode.addEventListener("change", () => {
  const next = mode.value as MarkdownEditorMode;
  const request = ++modeRequest;
  insert.disabled = true;
  void (async () => {
    if (next === "split") await editor.setSurfaceMode("preview");
    if (request !== modeRequest) return;
    await editor.setMode(next);
    if (request === modeRequest) insert.disabled = next === "preview" || next === "pretext";
  })().catch(reportError);
});
let fontRequest = 0;
let fontTask = Promise.resolve();
font.addEventListener("change", () => {
  const selected = font.value;
  const request = ++fontRequest;
  fontTask = fontTask.catch(() => {}).then(async () => {
    const family = await editorFont(selected);
    if (request === fontRequest) await editor.setLayoutStyle({ fontFamily: family });
  });
  void fontTask.catch(reportError);
});
const fontFile = document.querySelector<HTMLInputElement>("#font-file")!;
const importFont = document.querySelector<HTMLButtonElement>("#import-font")!;
importFont.onclick = () => fontFile.click();
fontFile.onchange = async () => {
  const file = fontFile.files?.[0];
  if (!file) return;
  importFont.disabled = true;
  try {
    await addFont(file, font, document.querySelector<HTMLSelectElement>('#export-settings [name="font"]')!);
  } catch {
    reportError(new Error(demoMessages(document.documentElement.lang).fontFailed));
  } finally {
    importFont.disabled = false;
    fontFile.value = "";
  }
};
fontSize.addEventListener("change", () => {
  const size = fontSize.valueAsNumber;
  if (!fontSize.checkValidity() || !Number.isFinite(size)) return;
  fontTask = fontTask.catch(() => {}).then(() => editor.setLayoutStyle({ fontSize: size }));
  void fontTask.catch(reportError);
});
let codeWrapRequest = 0;
codeWrap.addEventListener("change", () => {
  const value = codeWrap.value;
  if (value !== "wrap" && value !== "scroll") return;
  const request = ++codeWrapRequest;
  fontTask = fontTask.catch(() => {}).then(async () => {
    if (request === codeWrapRequest) await editor.setLayoutStyle({ codeBlockWrap: value });
  });
  void fontTask.catch(reportError);
});
typewriter.addEventListener("change", () => editor.input.setTypewriterMode(typewriter.checked));
theme.addEventListener("click", () => {
  const dark = document.documentElement.dataset["theme"] !== "dark";
  document.documentElement.dataset["theme"] = dark ? "dark" : "light";
  theme.setAttribute("aria-pressed", String(dark));
  syncThemeButtonLabel();
  void editor.invalidateLayout().catch(reportError);
});
mermaid.addEventListener("change", () => {
  void editor.setPluginEnabled("mermaid", mermaid.checked).catch(reportError);
});
headingFold.addEventListener("change", () => {
  void editor.setPluginEnabled("heading-fold", headingFold.checked).catch(reportError);
});
editorToolbar.addEventListener("change", () => {
  void editor.setPluginEnabled("toolbar", editorToolbar.checked).catch(reportError);
});
function selectedSample(): Promise<string> | string {
  const value = dataset.value;
  if (value !== "export-report") return sample(value);
  return fetch(new URL("./samples/engine-technical-note.md", document.baseURI)).then(response => {
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || type.startsWith("text/html")) {
      const error = new Error(currentMessages().sampleLoadError);
      (error as Error & { i18nKey?: string }).i18nKey = "sampleLoadError";
      throw error;
    }
    return response.text();
  });
}
let loadRequest = 0;
load.addEventListener("click", async () => {
  const request = ++loadRequest;
  try {
    clearError();
    const source = await selectedSample();
    if (request !== loadRequest) return;
    manualTables.clear();
    editor.setValue(source);
  } catch (error) {
    if (request === loadRequest) reportError(error);
  }
});
insert.addEventListener("click", async () => {
  try {
    clearError();
    const source = await selectedSample();
    const view = editor.input.view;
    // 与多行粘贴使用相同的输入事务，选区替换后光标落在新文本末尾。
    view.dispatch(view.state.replaceSelection(`\n${source}\n`), {
      userEvent: "input.paste",
      scrollIntoView: true,
    });
    view.focus();
  } catch (error) { reportError(error); }
});
window.addEventListener("beforeunload", () => {
  clearTimeout(widthTimer);
  exportJob?.abort();
  outline?.dispose();
  disposeShortcuts();
  disposeStyleLab();
  stopDemoLocale();
  unsubscribeCommandHint();
  runtime.dispose();
  editor.dispose();
  for (const url of imageUrls.values()) URL.revokeObjectURL(url);
  imageUrls.clear();
  worker.terminate();
});
void editor.open().then(() => {
  editorOpened = true;
  mode.disabled = font.disabled = codeWrap.disabled = load.disabled = insert.disabled = mermaid.disabled = headingFold.disabled = false;
  editorToolbar.disabled = typewriter.disabled = false;
  outlineButton.disabled = styleButton.disabled = performanceButton.disabled = commandsButton.disabled = false;
  shortcutsButton.disabled = exportButton.disabled = false;
  updateStatus();
}).catch(reportError);

function updateStatus(): void {
  if (status.hasAttribute("data-error")) return;
  const resolved = resolveDemoLocale(editor.i18n.locale);
  const messages = demoMessages(resolved);
  const analysis = editor.session.adapter.analysis;
  const state = textPending ? "pending"
    : analysis?.state === "complete" ? "complete"
    : analysis?.state === "failed" ? "failed"
    : analysis?.state === "cancelled" ? "cancelled"
    : "parsing";
  const label = state === "pending" ? messages.statusPending
    : state === "complete" ? messages.statusSynced
    : state === "failed" ? messages.statusSyncFailed
    : state === "cancelled" ? messages.statusSyncCancelled
    : messages.statusSyncParsing;
  status.dataset["state"] = state;
  if (status.textContent !== label) status.textContent = label;
  const lines = messages.lineCount(editor.session.adapter.text.lineCount.toLocaleString(resolved));
  if (documentSize.textContent !== lines) documentSize.textContent = lines;
}

function clearError(): void {
  delete status.dataset["error"];
  delete status.dataset["errorKey"];
}

function reportError(error: unknown): void {
  status.textContent = error instanceof Error ? error.message : String(error);
  status.dataset["error"] = "true";
  status.dataset["state"] = "error";
  if (error instanceof Error && "i18nKey" in error && typeof (error as { i18nKey?: unknown }).i18nKey === "string") {
    status.dataset["errorKey"] = (error as { i18nKey: string }).i18nKey;
  } else {
    delete status.dataset["errorKey"];
  }
  console.error(error);
}
