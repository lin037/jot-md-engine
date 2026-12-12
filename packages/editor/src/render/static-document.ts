import type { RenderNode, TextRange } from "@jot-md/editor-protocol";
import { defaultMarkdownComponentRegistry } from "../components/registry.js";
import { RenderNodeTranslator, type DomRenderContext } from "../components/common/dom-renderer.js";
import { projectedSource } from "../components/common/projected-source.js";
import type { ComponentStaticContext } from "../components/contracts.js";
import { highlightSource, requestSourceTokens } from "../components/source-highlight/index.js";
import { paintSourceTokens } from "../components/source-highlight/dom.js";
import { SOURCE_HIGHLIGHT_CSS } from "../components/source-highlight/styles.js";
import { EditorPluginRegistry, type MarkdownEditorPlugin } from "../plugins/registry.js";

export interface StaticDocumentOptions extends Pick<DomRenderContext, "resolveImageSrc" | "renderMath"> {
  readonly root: HTMLElement;
  readonly source: string;
  readonly plugins?: readonly MarkdownEditorPlugin[];
  /** Reuse the editor's document-scoped keys and preloaded preferences, without saving. */
  readonly table?: ComponentStaticContext["table"];
}

async function waitForStaticWork(work: Promise<unknown>, signal: AbortSignal): Promise<void> {
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
  });
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) onAbort();
    await Promise.race([cancelled, work]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Full document rendering with the common translator and registered components. */
export class StaticDocumentRenderer {
  readonly #translator = new RenderNodeTranslator();
  readonly #layout: (() => void | (() => void))[] = [];
  readonly #assets = new Set<(signal: AbortSignal) => Promise<void>>();
  readonly #diagrams: ((signal: AbortSignal) => Promise<void>)[] = [];
  readonly #plugins: EditorPluginRegistry;
  readonly #context: DomRenderContext;
  readonly #component: ComponentStaticContext;

  constructor(readonly options: StaticDocumentOptions) {
    const document = options.root.ownerDocument;
    this.#plugins = new EditorPluginRegistry(options.plugins);
    const read = ({ from, to }: TextRange) => options.source.slice(Number(from), Number(to));
    this.#context = {
      document, mode: "preview", sourceForRange: read,
      mountChild: node => this.mount(node),
      onDeferred: node => { throw new Error(`Incomplete static projection: ${node.kind}`); },
      ...(options.renderMath ? { renderMath: options.renderMath } : {}),
      ...(options.resolveImageSrc ? { resolveImageSrc: options.resolveImageSrc } : {}),
    };
    this.#component = {
      document, mount: node => this.mount(node), source: node => projectedSource(node, read),
      renderMath: (_node, source) => options.renderMath?.(source, true, document) ?? document.createTextNode(source),
      prepareCode: (node, source, host, code) => this.#prepareCode(node, source, host, code),
      ...(options.table ? { table: options.table } : {}),
      onLayout: layout => this.#layout.push(layout),
    };
  }

  mount(node: RenderNode): HTMLElement {
    const definition = defaultMarkdownComponentRegistry.resolve(node);
    const adapter = definition?.capabilities.static;
    if (adapter) {
      const model = definition.createModel(node);
      if (!model) throw new Error(`Invalid static component: ${node.kind}`);
      return adapter.mount(model, this.#component);
    }
    const element = this.#translator.mount(node, this.#context);
    if (node.kind === "blank-line") element.hidden = true;
    if (element.classList.contains("jot-unhandled-node")) {
      element.textContent = this.#context.sourceForRange(node.sourceRange);
      element.dataset["jotStaticFallback"] = node.kind;
    }
    return element;
  }

  layout(): void {
    const writes: (() => void)[] = [];
    for (const measure of this.#layout) {
      const apply = measure();
      if (typeof apply === "function") writes.push(apply);
    }
    for (const apply of writes) apply();
  }

  /** Run after mounting, so plugins and table measurements have their actual style context. */
  async prepare(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    this.layout();
    const assets = [...this.#assets];
    await waitForStaticWork(Promise.allSettled([
      ...assets.map(load => load(signal)), this.#context.document.fonts.ready, this.#renderDiagrams(signal),
    ]), signal);
    signal.throwIfAborted();
    for (const load of assets) this.#assets.delete(load);
    this.layout();
  }

  async refreshDiagrams(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await waitForStaticWork(this.#renderDiagrams(signal), signal);
    signal.throwIfAborted();
  }

  #renderDiagrams(signal: AbortSignal): Promise<void[]> {
    return Promise.all(this.#diagrams.map(render => render(signal)));
  }

  #prepareCode(node: RenderNode, source: string, host: HTMLElement, code: HTMLElement): void {
    const plugin = this.#plugins.codeBlock(node);
    if (plugin?.renderer.staticOutput === true) {
      this.#diagrams.push(async signal => {
        if (signal.aborted) return;
        try {
          const rendered = await plugin.renderer.render({ source, language: plugin.language, element: host,
            document: this.#context.document, signal, nodeId: node.id, cacheScope: this.options.root });
          if (!signal.aborted) {
            host.replaceChildren(rendered);
            delete host.dataset["jotStaticFallback"];
          }
        } catch {
          if (!signal.aborted) {
            host.replaceChildren(code.parentElement!);
            host.dataset["jotStaticFallback"] = plugin.pluginId;
          }
        }
      });
      return;
    }
    const highlight = highlightSource(node);
    if (!highlight) return;
    this.#assets.add(async signal => {
      if (signal.aborted) return;
      const document = this.#context.document;
      if (!document.head.querySelector("style[data-jot-static-syntax]")) {
        const style = document.createElement("style");
        style.dataset["jotStaticSyntax"] = "";
        style.textContent = SOURCE_HIGHLIGHT_CSS;
        document.head.append(style);
      }
      const tokens = await requestSourceTokens({ ...highlight, from: 0, to: source.length, quoteDepth: 0 },
        source, signal, document.defaultView);
      if (tokens && !signal.aborted) paintSourceTokens(code, source, tokens, 0);
    });
  }
}
