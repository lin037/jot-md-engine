import type { MermaidLibrary } from "../mermaid.js";
import { adaptiveFlowchart } from "./layout.js";

let loading: Promise<{ default: MermaidLibrary }> | undefined;
export function loadMermaid(): Promise<{ default: MermaidLibrary }> {
  return loading ??= Promise.all([import("mermaid"), import("@mermaid-js/layout-elk")])
    .then(([mermaid, { default: layouts }]) => {
      const layered = layouts.find(layout => layout.name === "elk");
      if (!layered) throw new Error("Mermaid ELK layered layout is missing");
      mermaid.default.registerLayoutLoaders([...layouts, {
        name: adaptiveFlowchart,
        loader: async () => {
          const { adaptiveRenderer } = await import("./flowchart.js");
          return adaptiveRenderer(mermaid.createCommonLayoutRenderer, layered);
        },
      }]);
      return { default: mermaid.default };
    }).catch((error: unknown) => { loading = undefined; throw error; });
}

/** Spread into createMermaidPlugin options to use the shared adaptive layout and loader. */
export const adaptiveFlowcharts = { load: loadMermaid, flowchartLayout: adaptiveFlowchart } as const;
