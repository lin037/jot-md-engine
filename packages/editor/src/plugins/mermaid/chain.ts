import type { LayoutData } from "mermaid";
import type { PlacedGraph } from "./fold.js";
import type { LayoutWidthRange } from "./layout.js";

type Node = LayoutData["nodes"][number];

/** Simple directed paths don't need a general graph solver. */
export function layoutChain(data: LayoutData, width: number, padding: number):
  { graph: PlacedGraph; range: LayoutWidthRange } | undefined {
  if (data.nodes.length !== data.edges.length + 1 || data.edges.some(edge => edge.label)) return;
  const outgoing = new Map(data.edges.map(edge => [edge.start, edge]));
  const targets = new Set(data.edges.map(edge => edge.end));
  if (outgoing.size !== data.edges.length || targets.size !== data.edges.length) return;
  const entry = data.nodes.find(node => !targets.has(node.id));
  if (!entry) return;
  const nodes = new Map(data.nodes.map(node => [node.id, node]));
  const path: Node[] = [];
  for (let node: Node | undefined = entry; node && path.length < nodes.size; node = nodes.get(outgoing.get(node.id)?.end ?? "")) {
    path.push(node);
  }
  if (path.length !== data.nodes.length) return;

  const horizontal = data.direction === "LR" || data.direction === "RL";
  const reverse = data.direction === "BT" || data.direction === "RL";
  const main = (node: Node) => (horizontal ? node.width : node.height)!;
  const cross = (node: Node) => (horizontal ? node.height : node.width)!;
  const rankGap: number = data.rankSpacing;
  const laneGap: number = data.nodeSpacing;
  const length = (lane: Node[]) => lane.reduce((sum, node) => sum + main(node), rankGap * (lane.length - 1));
  const breadth = (lane: Node[]) => Math.max(...lane.map(cross));
  const required = (extent: number) => Math.ceil(extent + padding);
  let lanes = [path];
  let min = 0, max = Infinity;
  if (horizontal) {
    const singleRow = required(length(path));
    min = singleRow;
    if (width < singleRow) {
      lanes = [];
      const limit = width - padding - rankGap; // Leave room for both ends of each wrap edge.
      let lane: Node[] = [], used = 0;
      for (const node of path) {
        const next = used + (lane.length ? rankGap : 0) + main(node);
        if (lane.length && next > limit) {
          max = Math.min(max, singleRow, required(next + rankGap));
          lanes.push(lane);
          lane = [];
          used = 0;
        }
        used += (lane.length ? rankGap : 0) + main(node);
        lane.push(node);
      }
      lanes.push(lane);
      min = required(Math.max(...lanes.filter(lane => lane.length > 1).map(length), 0) + rankGap);
      if (min > width) min = 0; // Every row already contains only one node.
    }
  } else if (length(path) > breadth(path)) {
    for (const count of [3, 2]) {
      if (2 * count > path.length) continue;
      const groups = Array.from({ length: count }, (_, i) =>
        path.slice(Math.ceil(i * path.length / count), Math.ceil((i + 1) * path.length / count)));
      const needed = required(groups.reduce((sum, group) => sum + breadth(group), laneGap * (count - 1)));
      if (width >= needed) {
        lanes = groups;
        min = needed;
        break;
      }
      max = Math.min(max, needed);
    }
  }

  const inset = lanes.length > 1 ? rankGap / 2 : 0;
  const mainSize = Math.max(...lanes.map(length)) + 2 * inset;
  const point = (u: number, v: number) => {
    if (reverse) u = mainSize - u;
    return horizontal ? { x: u, y: v } : { x: v, y: u };
  };
  const children = [], edges = [];
  let laneStart = 0;
  let previous: { node: Node; u: number; v: number } | undefined;
  for (const lane of lanes) {
    const laneSize = breadth(lane);
    const center = laneStart + laneSize / 2;
    let start = inset;
    for (const node of lane) {
      const origin = point(reverse ? start + main(node) : start, center - cross(node) / 2);
      children.push({ id: node.id, ...origin, width: node.width!, height: node.height! });
      if (previous) {
        const id = outgoing.get(previous.node.id)!.id;
        const gutter = laneStart - laneGap / 2;
        const bendPoints = node === lane[0] ? [
          point(previous.u + inset, previous.v), point(previous.u + inset, gutter),
          point(0, gutter), point(0, center),
        ] : [];
        edges.push({
          id, sources: [previous.node.id], targets: [node.id],
          sections: [{ id, startPoint: point(previous.u, previous.v), bendPoints, endPoint: point(start, center) }],
        });
      }
      previous = { node, u: start + main(node), v: center };
      start += main(node) + rankGap;
    }
    laneStart += laneSize + laneGap;
  }
  const crossSize = laneStart - laneGap;
  return {
    graph: { id: "", width: horizontal ? mainSize : crossSize, height: horizontal ? crossSize : mainSize, children, edges },
    range: { min, max },
  };
}
