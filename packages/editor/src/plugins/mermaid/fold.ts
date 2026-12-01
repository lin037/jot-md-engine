import type { ElkExtendedEdge, ElkNode, ElkPoint } from "elkjs/lib/elk-api.js";

export type PlacedGraph = ElkNode & { width: number; height: number };

export function routePoints(edge: ElkExtendedEdge): ElkPoint[] {
  const section = edge.sections![0]!;
  return [section.startPoint, ...section.bendPoints ?? [], section.endPoint];
}

// Fold only between layers crossed by a single forward edge. All other ELK
// geometry translates rigidly, so a decision, a merge or a cycle spanning the
// cut rules it out. A labelled connector keeps its label on its original leg.
export function foldAtBridge(base: PlacedGraph, down: boolean, gap: number): PlacedGraph | undefined {
  const graph = structuredClone(base);
  const nodes = graph.children!;
  const edges = graph.edges!;
  const labels = edges.flatMap(edge => edge.labels ?? []);
  const boxes = [...nodes, ...labels];
  const routes = new Map(edges.map(edge => [edge, routePoints(edge)]));
  // Work in reading order for both TD and BT. ELK node y denotes its top.
  function reflect() {
    for (const box of boxes) box.y = graph.height - box.y! - box.height!;
    for (const edge of edges) for (const p of routePoints(edge)) p.y = graph.height - p.y;
  }
  if (!down) reflect();
  const bands = nodes.map(node => ({ top: node.y!, bottom: node.y! + node.height! })).sort((a, b) => a.top - b.top);
  const cuts: number[] = [];
  let bottom = bands[0]!.bottom;
  for (const band of bands.slice(1)) {
    if (band.top > bottom) cuts.push((bottom + band.top) / 2);
    bottom = Math.max(bottom, band.bottom);
  }
  cuts.sort((a, b) => Math.abs(a - graph.height / 2) - Math.abs(b - graph.height / 2));
  const top = bands[0]!.top;
  for (const cut of cuts) {
    if (labels.some(label => label.y! <= cut && label.y! + label.height! >= cut)) continue;
    const across = [];
    for (const [edge, route] of routes) {
      for (let i = 1; i < route.length; i++) {
        if ((route[i - 1]!.y < cut) !== (route[i]!.y < cut)) across.push({ edge, route, i });
      }
      if (across.length > 1) break;
    }
    if (across.length !== 1) continue;
    const { edge, route, i } = across[0]!;
    const from = route[i - 1]!, to = route[i]!;
    if (from.y >= cut || from.x !== to.x || to.y === cut) continue;
    let leftMin = from.x, leftMax = from.x, rightMin = to.x, rightMax = to.x;
    for (const box of boxes) {
      if (box.y! < cut) {
        leftMin = Math.min(leftMin, box.x!);
        leftMax = Math.max(leftMax, box.x! + box.width!);
      } else {
        rightMin = Math.min(rightMin, box.x!);
        rightMax = Math.max(rightMax, box.x! + box.width!);
      }
    }
    for (const points of routes.values()) for (const p of points) {
      if (p.y < cut) {
        leftMin = Math.min(leftMin, p.x);
        leftMax = Math.max(leftMax, p.x);
      } else {
        rightMin = Math.min(rightMin, p.x);
        rightMax = Math.max(rightMax, p.x);
      }
    }
    const dx = leftMax + gap - rightMin, dy = top - cut;
    const lane = leftMax + gap / 2, x = from.x;
    for (const box of boxes) if (box.y! >= cut) {
      box.x! += dx;
      box.y! += dy;
    }
    for (const points of routes.values()) for (const p of points) if (p.y >= cut) {
      p.x += dx;
      p.y += dy;
    }
    const connector = [
      ...route.slice(0, i), { x, y: cut }, { x: lane, y: cut },
      { x: lane, y: top }, { x: x + dx, y: top }, ...route.slice(i),
    ];
    edge.sections![0]!.bendPoints = connector.slice(1, -1);
    graph.width = rightMax + dx - leftMin;
    graph.height = Math.max(cut, graph.height + dy);
    if (!down) reflect();
    return graph;
  }
  return undefined;
}
