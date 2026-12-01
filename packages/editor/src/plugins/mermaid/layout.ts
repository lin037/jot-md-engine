// A layout remains valid throughout this interval of content widths (CSS px).
export interface LayoutWidthRange {
  readonly min: number;
  readonly max: number;
}

export const adaptiveFlowchart = "jot-flowchart";
export const anyWidth: LayoutWidthRange = { min: 0, max: Infinity };
// Mermaid passes the render ID into its public layout hook, including across asynchronous measurement.
export const mermaidStages = new Map<string, { width: number; range: LayoutWidthRange; signal: AbortSignal }>();

export function fitsLayout(width: number, range: LayoutWidthRange): boolean {
  return width >= range.min && width < range.max;
}
