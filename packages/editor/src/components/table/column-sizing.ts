import type { TableLayoutEvidence } from "./layout.js";

export const COMFORT_COLUMNS = 28;

// In adaptive mode, reserve a single line for compact labels. Once there
// are prose columns, only they benefit from the remaining line length.
export function adaptiveDemand(evidence?: TableLayoutEvidence): TableLayoutEvidence | undefined {
  const typical = evidence?.typicalColumns;
  if (!typical) return evidence;
  const wraps = typical.some(size => size > COMFORT_COLUMNS);
  if (!wraps) return { demandWeights: typical };
  return {
    typicalColumns: typical,
    demandWeights: evidence?.wrapWeights ?? typical.map(size => Math.max(0, size - COMFORT_COLUMNS)),
  };
}

export function reconcileAvailableWidth(
  widths: number[],
  lowerBounds: readonly number[],
  availableWidth: number,
  maximum: number,
  pinned: ReadonlySet<number>,
  evidence: TableLayoutEvidence | undefined,
  fallbackToWidthWeights: boolean,
): void {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return;
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (total < availableWidth) {
    distributeSlack(
      widths,
      availableWidth - total,
      maximum,
      pinned,
      evidence,
      fallbackToWidthWeights,
    );
    return;
  }

  let deficit = total - availableWidth;
  const typical = evidence?.typicalColumns;
  // First take space from wrapping prose. Only break short labels if even
  // minimum-width prose cannot accommodate the viewport.
  function shrink(proseOnly: boolean): void {
    if (deficit <= 0) return;
    const capacity = (index: number) => pinned.has(index) ||
      (proseOnly && (typical?.[index] ?? 0) <= COMFORT_COLUMNS)
      ? 0 : Math.max(0, widths[index]! - lowerBounds[index]!);
    let available = 0;
    for (let i = 0; i < widths.length; i++) available += capacity(i);
    if (!available) return;
    const fraction = Math.min(1, deficit / available);
    for (let i = 0; i < widths.length; i++) widths[i] = widths[i]! - capacity(i) * fraction;
    deficit -= available * fraction;
  }
  if (typical) shrink(true);
  shrink(false);
}

function distributeSlack(
  widths: number[],
  remaining: number,
  maximum: number,
  pinned: ReadonlySet<number>,
  evidence: TableLayoutEvidence | undefined,
  fallbackToWidthWeights: boolean,
): void {
  if (!Number.isFinite(remaining) || remaining <= 0) return;

  const active = () => widths
    .map((width, index) => ({ index, width }))
    .filter(({ index, width }) => !pinned.has(index) && width < maximum - 0.5);

  while (remaining > 0.5) {
    const candidates = active();
    if (candidates.length === 0) return;
    const demandWeights = candidates.map((candidate) => ({
      ...candidate,
      weight: tableColumnDemandWeight(candidate.index, evidence),
    }));
    const demandWeight = demandWeights.reduce((sum, candidate) => sum + candidate.weight, 0);
    const weight = demandWeight > 0
      ? demandWeight
      : fallbackToWidthWeights
        ? candidates.reduce((sum, candidate) => sum + candidate.width, 0)
        : 0;
    if (weight <= 0) return;
    let distributed = 0;
    for (const candidate of demandWeights) {
      const candidateWeight = demandWeight > 0
        ? candidate.weight
        : candidate.width;
      const share = remaining * candidateWeight / weight;
      const delta = Math.min(share, maximum - candidate.width);
      widths[candidate.index] = candidate.width + delta;
      distributed += delta;
    }
    if (distributed <= 0.5) return;
    remaining -= distributed;
  }
}

/**
 * 将 Rust 的逻辑布局摘要转换为剩余空间权重。
 *
 * max-average 是“少数长 cell 造成的换行压力”，average 则避免所有内容都较长时
 * 完全没有弹性。这个权重不代表 CSS 像素比例，只用于决定哪一列先获得额外空间。
 */
function tableColumnDemandWeight(
  index: number,
  evidence: TableLayoutEvidence | undefined,
): number {
  if (evidence === undefined) return 0;
  const total = evidence.totalDisplayColumns?.[index] ?? 0;
  const demand = evidence.demandWeights?.[index];
  if (demand !== undefined) {
    return Number.isFinite(demand) && demand > 0 ? demand : 0;
  }
  const maximum = Math.max(
    evidence.maxDisplayColumns?.[index] ?? 0,
    evidence.maxUnbreakableColumns?.[index] ?? 0,
  );
  const count = evidence.nonEmptyCells?.[index] ?? evidence.rowCount ?? 0;
  if (count <= 0 || (total <= 0 && maximum <= 0)) return 0;
  const average = total / count;
  const outlierPressure = Math.max(0, maximum - Math.max(average, 4));
  const densityPressure = Math.max(0, average - 4);
  return outlierPressure * 2 + densityPressure;
}
