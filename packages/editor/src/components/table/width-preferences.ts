/** Sparse user overrides in CSS pixels. A positive basis scales them with the container. */
export interface TableWidthPreference {
  readonly columns: number;
  readonly basis: number;
  readonly widths: readonly (readonly [column: number, pixels: number])[];
}

/** Hosts scope keys to a document. Preload asynchronous stores before mounting. */
export interface TableWidthStorage {
  load(tableKey: string): TableWidthPreference | null | undefined;
  save(tableKey: string, preference: TableWidthPreference | null): void;
}

export function readWidthPreference(
  storage: Pick<TableWidthStorage, "load"> | undefined, key: string, columns: number,
): TableWidthPreference | undefined {
  try {
    const value = storage?.load(key);
    if (!value || value.columns !== columns || !Number.isFinite(value.basis) || value.basis < 0 ||
      !Array.isArray(value.widths) || value.widths.length > columns) return;
    const seen = new Set<number>();
    for (const pair of value.widths) {
      if (!Array.isArray(pair) || pair.length !== 2) return;
      const [index, width] = pair;
      if (!Number.isSafeInteger(index) || index < 0 || index >= columns || seen.has(index) ||
        !Number.isFinite(width) || width <= 0) return;
      seen.add(index);
    }
    return value;
  } catch {
    // Storage may be unavailable in a sandboxed WebView.
    return;
  }
}
