import type { Revision } from "@jot-md/editor-protocol";
import type { EditorDocumentSession } from "../adapter/session.js";
import { resolveImageSource, stringAttribute } from "../components/common/dom-renderer.js";

export interface EditorImageGallery {
  readonly source: string;
  readonly images: readonly {
    readonly id: string;
    readonly from: number;
    readonly to: number;
    readonly url: string;
    readonly alt: string;
  }[];
}

function waitForAnalysis(session: EditorDocumentSession, revision: Revision, signal: AbortSignal): Promise<boolean> {
  const state = () => session.adapter.revision !== revision || signal.aborted
    ? "cancelled" : session.adapter.analysis?.state;
  if (state() !== "pending") return Promise.resolve(state() === "complete");
  return new Promise(resolve => {
    const finish = (complete: boolean) => {
      unsubscribe();
      signal.removeEventListener("abort", abort);
      resolve(complete);
    };
    const abort = () => finish(false);
    const unsubscribe = session.subscribe(() => {
      const analysis = state();
      if (analysis !== "pending") finish(analysis === "complete");
    });
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Read a confirmed snapshot only when the viewer opens. It never seeds the editing projection. */
export async function readEditorImageGallery(
  session: EditorDocumentSession,
  settleInput: () => Promise<void>,
  resolveSrc: ((destination: string) => string | undefined) | undefined,
  signal: AbortSignal,
): Promise<EditorImageGallery | undefined> {
  await settleInput();
  const { revision, text } = session.adapter;
  const source = text.text;
  if (!await waitForAnalysis(session, revision, signal) || signal.aborted) return undefined;
  const effect = await session.project([{
    parentId: "0", axis: "document-images", maxDepth: 0,
    window: { type: "index", from: 0, toExclusive: 0xffffffff },
  }]);
  if (signal.aborted || session.adapter.revision !== revision) return undefined;
  const operation = effect.renderPatch?.operations.find(({ axis }) => axis === "document-images");
  if (operation === undefined) return undefined;
  const images = operation.inserted.flatMap(node => {
    const url = resolveImageSource(stringAttribute(node, "destination"), resolveSrc);
    return url === undefined ? [] : [{
      id: node.id, from: Number(node.sourceRange.from), to: Number(node.sourceRange.to),
      url, alt: stringAttribute(node, "alt") ?? "",
    }];
  });
  return { source, images };
}
