import type { ELK, ElkNode } from "elkjs/lib/elk-api.js";
import type { createCommonLayoutRenderer, LayoutData, LayoutLoaderDefinition } from "mermaid";
import { layoutChain } from "./chain.js";
import { foldAtBridge, routePoints, type PlacedGraph } from "./fold.js";
import { mermaidStages } from "./layout.js";

type Renderer = Awaited<ReturnType<LayoutLoaderDefinition["loader"]>>;
// ELK routes orthogonally. Count transverse crossings, excluding shared ports
// and bends, before accepting an alternative layering.
function crossings(graph: ElkNode): number {
  const horizontal = [], vertical = [];
  for (const edge of graph.edges ?? []) {
    const route = routePoints(edge);
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1]!, b = route[i]!;
      if (a.y === b.y) horizontal.push({ edge, y: a.y, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x) });
      else if (a.x === b.x) vertical.push({ edge, x: a.x, top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) });
    }
  }
  let count = 0;
  for (const h of horizontal) for (const v of vertical) {
    if (h.edge !== v.edge && v.x > h.left && v.x < h.right && h.y > v.top && h.y < v.bottom) count++;
  }
  return count;
}

function labelsClear(graph: ElkNode): boolean {
  const occupied = (graph.children ?? []).map(node => ({
    left: node.x!, top: node.y!, right: node.x! + node.width!, bottom: node.y! + node.height!,
  }));
  for (const edge of graph.edges ?? []) for (const label of edge.labels ?? []) {
    const left = label.x!, top = label.y!, right = left + label.width!, bottom = top + label.height!;
    if (occupied.some(box => left < box.right && right > box.left && top < box.bottom && bottom > box.top)) return false;
    occupied.push({ left, top, right, bottom });
  }
  return true;
}

function measuredGraph(data: LayoutData, direction: string): ElkNode {
  const targets = new Set(data.edges.map(edge => edge.end));
  const sources = data.nodes.filter(node => !targets.has(node.id));
  const entry = sources.length === 1 ? sources[0]!.id : undefined;
  const children = data.nodes.map(node => ({
    id: node.id, width: node.width!, height: node.height!,
    ...(node.id === entry
      ? { layoutOptions: { "elk.layered.layering.layerConstraint": "FIRST" } } : {}),
  }));
  // DFS starts at the real entry even when Mermaid declarations start inside a loop.
  if (entry) children.sort((a, b) => Number(b.id === entry) - Number(a.id === entry));
  return {
    id: "", children,
    layoutOptions: {
      "elk.algorithm": "layered", "elk.direction": direction,
      "elk.spacing.nodeNode": String(data.nodeSpacing),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(data.rankSpacing),
      "elk.layered.mergeEdges": "false",
      ...(entry ? { "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST" } : {}),
    },
    edges: data.edges.map(edge => ({
      id: edge.id, sources: [edge.start!], targets: [edge.end!],
      labels: edge.label ? [{ text: edge.label, width: edge.width!, height: edge.height!,
        layoutOptions: { "elk.edgeLabels.placement": "CENTER", "elk.edgeLabels.inline": "true" } }] : [],
    })),
  };
}

function applyGeometry(data: LayoutData, graph: ElkNode): void {
  const nodes = new Map(data.nodes.map(node => [node.id, node]));
  for (const child of graph.children!) {
    const node = nodes.get(child.id)!;
    node.x = child.x! + child.width! / 2;
    node.y = child.y! + child.height! / 2;
  }
  const edges = new Map(data.edges.map(edge => [edge.id, edge]));
  for (const routed of graph.edges!) {
    const edge = edges.get(routed.id)!;
    const start = nodes.get(edge.start!)!, end = nodes.get(edge.end!)!;
    const route = routePoints(routed);
    // Retain Mermaid's shape-specific ports (diamonds, circles, etc.).
    route[0] = start.intersect?.(route[1]) ?? route[0]!;
    route[route.length - 1] = end.intersect?.(route[route.length - 2]) ?? route[route.length - 1]!;
    edge.points = route;
    edge.curve = "rounded";
    const label = routed.labels?.[0];
    if (label) {
      edge.x = label.x! + label.width! / 2;
      edge.y = label.y! + label.height! / 2;
    }
  }
}

export function adaptiveRenderer(common: typeof createCommonLayoutRenderer, layered: LayoutLoaderDefinition): Renderer {
  let engine: Promise<ELK> | undefined;
  const render = common({
    paintOptions: { skipIntersect: true },
    async runLayoutCore(data) {
      const stage = data.diagramId ? mermaidStages.get(data.diagramId) : undefined;
      const padding = 2 * (data.config.flowchart?.diagramPadding ?? 8);
      stage?.signal.throwIfAborted();
      const chain = stage && layoutChain(data, stage.width, padding);
      if (stage && chain) {
        stage.range = chain.range;
        applyGeometry(data, chain.graph);
        return;
      }

      engine ??= import("elkjs/lib/elk.bundled.js").then(({ default: bundle }) => {
        // elkjs ships a CommonJS constructor with an ESM declaration.
        const Elk = bundle as unknown as new () => ELK;
        return new Elk();
      }).catch((error: unknown) => { engine = undefined; throw error; });
      const elk = await engine;
      stage?.signal.throwIfAborted();
      const direction = data.direction === "LR" ? "RIGHT" : data.direction === "RL" ? "LEFT" :
        data.direction === "BT" ? "UP" : "DOWN";
      const input = measuredGraph(data, direction);
      const entry = input.children!.find(node => node.layoutOptions)?.id;
      const base = await elk.layout(input) as PlacedGraph;
      stage?.signal.throwIfAborted();

      let best = base;
      if (stage && (direction === "DOWN" || direction === "UP") && base.height > base.width) {
        const down = direction === "DOWN";
        const folded = foldAtBridge(base, down, data.nodeSpacing);
        if (folded && folded.height < base.height) {
          const required = Math.ceil(folded.width + padding);
          const first = folded.children!.find(node => node.id === entry);
          const entryFirst = !first || folded.children!.every(node => down ? node.y! >= first.y! :
            node.y! + node.height! <= first.y! + first.height!);
          if (entryFirst && labelsClear(folded) && crossings(folded) <= crossings(base)) {
            if (stage.width >= required) {
              best = folded;
              stage.range = { min: required, max: Infinity };
            } else stage.range = { min: 0, max: required };
          }
        }
      }
      applyGeometry(data, best);
    },
  });
  return { async render(data, svg, helpers) {
    if (data.edges.length &&
        data.nodes.every(node => !node.isGroup && !node.parentId) &&
        data.edges.every(edge => edge.start && edge.end && edge.start !== edge.end)) {
      await render(data, svg, helpers);
    } else {
      const standard = await layered.loader();
      await standard.render(data, svg, helpers, { algorithm: layered.algorithm ?? "elk.layered" });
    }
  } };
}
