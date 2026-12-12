export const stages = {
  draft: ["projection", "mount"],
  pdf: ["draftWait", "setup", "artwork", "fonts", "typeset", "firstPage"],
} as const;
export type ExportKind = keyof typeof stages;
export type ExportStage = typeof stages[ExportKind][number];

// Keep one completed measurement per kind, with numeric timings only. Worker durations
// use its own monotonic clock, so never compare absolute timestamps across contexts.
export function recordTiming<K extends ExportKind>(kind: K, start: number, detail: Record<typeof stages[K][number], number>) {
  const name = "jot.export." + kind;
  performance.clearMeasures(name);
  performance.measure(name, { start, detail });
}
