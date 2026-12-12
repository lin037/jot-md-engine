import { adaptiveFlowchart, anyWidth, fitsLayout, mermaidStages, type LayoutWidthRange } from "./mermaid/layout.js";
import { editorI18nAt } from "../core/i18n.js";
import type { MarkdownEditorPlugin } from "./registry.js";

/** The caller supplies Mermaid so the core editor never downloads it. */
export interface MermaidLibrary {
  initialize(config: {
    readonly startOnLoad: false;
    readonly securityLevel: "strict";
    readonly suppressErrorRendering: true;
    readonly maxTextSize: number;
    readonly maxEdges: number;
    readonly theme: MermaidTheme;
    readonly htmlLabels?: boolean;
    readonly themeVariables?: MermaidThemeVariables;
    readonly layout?: "elk" | typeof adaptiveFlowchart;
    readonly flowchart?: {
      readonly nodeSpacing: number;
      readonly rankSpacing: number;
      readonly padding: number;
      readonly wrappingWidth: number;
    };
    readonly elk?: { readonly mergeEdges: boolean; readonly considerModelOrder: "NONE" };
  }): void;
  detectType?(source: string): string;
  render(id: string, source: string, container?: Element): Promise<{ readonly svg: string }>;
}

export interface MermaidPluginOptions {
  /** For example, `() => import("mermaid")`. Called only for a visible diagram. */
  readonly load: () => Promise<{ readonly default: MermaidLibrary } | MermaidLibrary>;
  readonly enabled?: boolean;
  /** Default layout for flowcharts. The loader must register ELK when enabled. */
  readonly flowchartLayout?: "elk" | typeof adaptiveFlowchart;
  readonly maxSourceLength?: number;
  /** Defaults to the current editor text color; may be supplied explicitly. */
  readonly theme?: MermaidTheme | ((element: HTMLElement) => MermaidTheme);
  /** Per-render Mermaid variables. Use the "base" theme for a custom palette. */
  readonly themeVariables?: MermaidThemeVariables | ((element: HTMLElement) => MermaidThemeVariables);
  /** Maximum cached diagrams per rendering host; 0 disables caching. */
  readonly cacheMaxEntries?: number;
  /** Approximate maximum cached source and SVG bytes per host; 0 disables caching. */
  readonly cacheMaxBytes?: number;
}

export type MermaidTheme = "default" | "dark" | "forest" | "neutral" | "base";
interface CachedDiagram {
  readonly key: string;
  readonly svg: string;
  readonly range: LayoutWidthRange;
  readonly bytes: number;
}

type MermaidThemeVariables = Readonly<Record<string, string | number | boolean>>;

let nextDiagramId = 0;
// A caller can share Mermaid across editors. Its configuration is library-wide.
const renderTails = new WeakMap<MermaidLibrary, Promise<void>>();
const initializedLibraries = new WeakSet<MermaidLibrary>();

/** Optional, lazy renderer for Rust-confirmed fenced code with language mermaid. */
export function createMermaidPlugin(options: MermaidPluginOptions): MarkdownEditorPlugin {
  const maxSourceLength = options.maxSourceLength ?? 50_000;
  const cacheMaxEntries = cacheLimit(options.cacheMaxEntries, 64, "cacheMaxEntries");
  const cacheMaxBytes = cacheLimit(options.cacheMaxBytes, 4 * 1024 * 1024, "cacheMaxBytes");
  const caches = new WeakMap<object, { entries: Map<string, CachedDiagram>; bytes: number }>();
  let loading: Promise<MermaidLibrary> | undefined;
  const library = (): Promise<MermaidLibrary> => {
    if (loading === undefined) {
      loading = options.load().then((module) => "default" in module ? module.default : module)
        .catch((error: unknown) => { loading = undefined; throw error; });
    }
    return loading;
  };
  return {
    id: "mermaid",
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    codeBlocks: [{
      languages: ["mermaid"],
      staticOutput: true,
      maxSourceLength,
      rerenderOnLayout: true,
      render({ source, document, element: host, signal, nodeId, cacheScope, invalidateLayout }) {
        const theme = typeof options.theme === "function" ? options.theme(host) :
          options.theme ?? inferTheme(host);
        const themeVariables = typeof options.themeVariables === "function" ? options.themeVariables(host) :
          options.themeVariables;
        // Each runtime and node owns its own SVG IDs. Sharing markup across
        // different nodes or editors would create duplicate DOM references.
        const key = JSON.stringify([nodeId, theme, themeVariables, source]);
        const contentWidth = () => {
          const visible = host.querySelector<HTMLElement>(".jot-mermaid__viewport")?.clientWidth;
          if (visible) return visible;
          if (!host.clientWidth) return document.documentElement.clientWidth;
          const style = document.defaultView?.getComputedStyle(host);
          return host.clientWidth - (parseFloat(style?.paddingLeft ?? "") || 0) - (parseFloat(style?.paddingRight ?? "") || 0);
        };
        const readCache = () => {
          const entries = caches.get(cacheScope)?.entries;
          if (!entries) return undefined;
          const width = contentWidth();
          for (const [variant, cached] of entries) {
            if (cached.key !== key || !fitsLayout(width, cached.range)) continue;
            entries.delete(variant);
            entries.set(variant, cached);
            return cached;
          }
          return undefined;
        };
        const saveCache = (svg: string, range: LayoutWidthRange): void => {
          const bytes = (key.length + svg.length) * 2;
          if (cacheMaxEntries === 0 || cacheMaxBytes === 0 || bytes > cacheMaxBytes) return;
          let cache = caches.get(cacheScope);
          if (cache === undefined) {
            cache = { entries: new Map(), bytes: 0 };
            caches.set(cacheScope, cache);
          }
          const variant = JSON.stringify([key, range.min, range.max]);
          const previous = cache.entries.get(variant);
          if (previous !== undefined) cache.bytes -= previous.bytes;
          cache.entries.delete(variant);
          cache.entries.set(variant, { key, svg, range, bytes });
          cache.bytes += bytes;
          while (cache.entries.size > cacheMaxEntries || cache.bytes > cacheMaxBytes) {
            const oldest = cache.entries.keys().next().value as string | undefined;
            if (oldest === undefined) break;
            cache.bytes -= cache.entries.get(oldest)!.bytes;
            cache.entries.delete(oldest);
          }
        };
        const makeElement = ({ svg, range }: { svg: string; range: LayoutWidthRange }) =>
          createDiagram(host, svg, theme, signal, contentWidth(), range, invalidateLayout);
        const cached = readCache();
        if (cached !== undefined) return makeElement(cached);

        return library().then((mermaid) => {
          const previous = renderTails.get(mermaid);
          const task = (previous ?? Promise.resolve()).then(async () => {
            if (signal.aborted) throw new DOMException("Diagram render cancelled", "AbortError");
            // An earlier request may have finished while this one waited.
            const queued = readCache();
            if (queued !== undefined) return makeElement(queued);

            const config = {
              startOnLoad: false,
              securityLevel: "strict",
              suppressErrorRendering: true,
              maxTextSize: maxSourceLength,
              maxEdges: 500,
              theme,
              ...(themeVariables === undefined ? {} : { themeVariables: { ...themeVariables } }),
            } as const;
            // Mermaid registers its built-in type detectors on the first initialize.
            const initialized = initializedLibraries.has(mermaid);
            if (!initialized) {
              mermaid.initialize(config);
              initializedLibraries.add(mermaid);
            }
            const type = options.flowchartLayout ? mermaid.detectType?.(source) : undefined;
            if (options.flowchartLayout && (type === "flowchart" || type?.startsWith("flowchart-"))) {
              mermaid.initialize({
                ...config,
                layout: options.flowchartLayout,
                flowchart: { nodeSpacing: 26, rankSpacing: 30, padding: 10, wrappingWidth: 215 },
                elk: { mergeEdges: false, considerModelOrder: "NONE" },
              });
            } else if (initialized) {
              mermaid.initialize(config);
            }

            // Keep Mermaid's measurable drawing stage out of the page flow.
            const staging = document.createElement("div");
            staging.setAttribute("data-jot-mermaid-stage", "");
            staging.setAttribute("aria-hidden", "true");
            const width = Math.max(1, contentWidth());
            staging.style.cssText = `position:fixed;top:0;left:0;width:${width}px;height:0;overflow:hidden;visibility:hidden;pointer-events:none;z-index:-1`;
            (document.body ?? document.documentElement).append(staging);
            const stage = { width, signal, range: anyWidth };
            const id = `jot-mermaid-${++nextDiagramId}`;
            mermaidStages.set(id, stage);
            let result: { readonly svg: string };
            try {
              result = await mermaid.render(id, source, staging);
            } finally {
              mermaidStages.delete(id);
              staging.remove();
            }
            // A completed SVG also serves a newer, queued request for this node.
            saveCache(result.svg, stage.range);
            signal.throwIfAborted();
            return makeElement({ svg: result.svg, range: stage.range });
          });
          renderTails.set(mermaid, task.then(() => undefined, () => undefined));
          return task;
        });
      },
    }],
  };
}

function createDiagram(host: HTMLElement, svg: string, theme: MermaidTheme, signal: AbortSignal,
  initialWidth: number, range: LayoutWidthRange, invalidateLayout?: () => void): HTMLElement {
  const { ownerDocument: document } = host;
  const figure = document.createElement("div");
  figure.className = "jot-mermaid";
  figure.dataset["jotMermaidTheme"] = theme;
  const viewport = document.createElement("div");
  viewport.className = "jot-mermaid__viewport";
  viewport.innerHTML = svg;
  figure.append(viewport);

  const diagram = viewport.querySelector("svg");
  if (diagram === null) throw new Error("Mermaid did not return an SVG diagram");
  const { width, height } = diagram.viewBox.baseVal;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || signal.aborted) return figure;

  figure.style.setProperty("--jot-mermaid-width", `${width}px`);
  figure.style.setProperty("--jot-mermaid-preview-width", `calc(var(--jot-mermaid-preview-height) * ${width / height})`);
  diagram.style.removeProperty("max-width");

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "jot-mermaid__toggle";
  toggle.hidden = true;
  figure.prepend(toggle);

  const i18n = editorI18nAt(host);
  let overview = false;
  const toggleLabel = () => i18n.t(overview ? "Back to diagram" : "Show overview");
  i18n.bind(toggle, "textContent", toggleLabel);
  const updateViewport = (available: number) => {
    if (!available) return;
    const fittedHeight = height * Math.min(1, available / width);
    toggle.hidden = !overview && fittedHeight <= (document.defaultView?.innerHeight ?? Infinity);
  };
  toggle.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
  });
  toggle.addEventListener("click", () => {
    overview = !overview;
    figure.toggleAttribute("data-jot-mermaid-overview", overview);
    toggle.textContent = toggleLabel();
    updateViewport(viewport.clientWidth);
  });
  // Include the toggle in the initial block height before it enters the document.
  updateViewport(initialWidth);
  const Observer = document.defaultView?.ResizeObserver;
  if (Observer) {
    const observer = new Observer(() => {
      const width = viewport.clientWidth;
      if (width && !fitsLayout(width, range) && invalidateLayout && !signal.aborted) invalidateLayout();
      else updateViewport(width);
    });
    observer.observe(viewport);
    signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  } else {
    toggle.hidden = false;
  }
  return figure;
}

function cacheLimit(value: number | undefined, fallback: number, name: string): number {
  const limit = value ?? fallback;
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError(`${name} must be a non-negative integer`);
  return limit;
}

function inferTheme(element: HTMLElement): MermaidTheme {
  const color = element.ownerDocument.defaultView?.getComputedStyle(element).color ?? "";
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/u.exec(color);
  if (match === null) return "default";
  const lightness = (Number(match[1]) * .2126 + Number(match[2]) * .7152 + Number(match[3]) * .0722) / 255;
  return lightness > .5 ? "dark" : "default";
}
