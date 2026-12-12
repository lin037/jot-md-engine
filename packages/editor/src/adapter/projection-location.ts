import type { ProjectionAxis, Utf16Offset } from "@jot-md/editor-protocol";
import type { EditorDocumentSession } from "./session.js";

export function locateProjectedSource(session: EditorDocumentSession, parentId: string,
  axis: ProjectionAxis, skip = 0): (offset: number) => Promise<number | undefined> {
  return async offset => {
    const revision = session.adapter.revision;
    const position = offset as Utf16Offset;
    const effect = await session.project([{ parentId, axis, maxDepth: 0,
      window: { type: "around-range", range: { from: position, to: position }, before: 0, after: 0 } }]);
    if (revision !== session.adapter.revision) return undefined;
    const operation = effect.renderPatch?.operations.find(slice => slice.parentId === parentId && slice.axis === axis);
    const relative = operation?.inserted.findIndex(node => node.sourceRange.from <= position && position < node.sourceRange.to);
    if (!operation || relative === undefined || relative < 0) return undefined;
    const index = operation.from + relative - skip;
    return index >= 0 ? index : undefined;
  };
}
