/** Register the on-demand layout only when Mermaid is first requested. */
let library: Promise<typeof import("mermaid")> | undefined;
export function loadMermaid() {
  return library ??= Promise.all([import("mermaid"), import("@mermaid-js/layout-elk")])
    .then(([mermaid, elk]) => {
      mermaid.default.registerLayoutLoaders(elk.default);
      return mermaid;
    })
    .catch((error: unknown) => { library = undefined; throw error; });
}
