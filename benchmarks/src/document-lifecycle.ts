import type { DocumentId, Revision } from "@jot-md/editor-protocol";
import { MarkdownEditor } from "../../packages/editor/src/index.js";

const scenarios = ["first-edit", "switch-document", "switch-back"] as const;
export type LifecycleScenario = typeof scenarios[number];

export function isLifecycleScenario(name: string): name is LifecycleScenario {
  return scenarios.some(scenario => scenario === name);
}

function mountDocument(parent: HTMLElement, source: string, onInput?: () => void) {
  const root = parent.ownerDocument.createElement("div");
  root.style.height = "100%";
  parent.append(root);
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const errors: string[] = [];
  worker.addEventListener("error", event => errors.push(event.message));
  const editor = new MarkdownEditor({
    root, mode: "live-preview",
    session: {
      endpoint: worker, documentId: "benchmark" as DocumentId, generation: 1, source,
      syntaxProfile: { id: "default", version: 1, enabledExtensions: [] },
    },
    ...(onInput === undefined ? {} : { input: { onInputTransaction: onInput } }),
    onError: error => errors.push(String(error)),
  });
  const opened = editor.open();
  return {
    root, editor, worker, opened, errors,
    dispose() { editor.dispose(); worker.terminate(); root.remove(); },
  };
}

async function firstVisibleFrame(editor: MarkdownEditor, marker: string, start: number) {
  const view = editor.input.view;
  let previous: number | undefined;
  while (performance.now() - start < 15_000) {
    const time = await new Promise<number>(resolve => requestAnimationFrame(() => resolve(performance.now())));
    const pane = view.scrollDOM.getBoundingClientRect();
    const visible = Array.from(view.contentDOM.querySelectorAll(".cm-line")).some(line => {
      if (!line.textContent?.includes(marker)) return false;
      const box = line.getBoundingClientRect();
      return box.height > 0 && box.bottom > pane.top && box.top < pane.bottom;
    });
    if (visible && previous !== undefined) return previous;
    previous = visible ? time : undefined;
  }
  throw new Error("document marker did not become visible");
}

export async function prepareLifecycle(
  root: HTMLElement,
  scenario: LifecycleScenario,
  fixture: string,
  verifySavedRevision: (worker: Worker, revision: Revision, source: string) => Promise<number>,
) {
  root.replaceChildren();
  const marker = "LIFECYCLE_TARGET";
  const oldMarker = "LIFECYCLE_OTHER";
  const source = marker + "\n\n" + fixture;
  const otherSource = oldMarker + "\n\n" + fixture;
  const documents: ReturnType<typeof mountDocument>[] = [];
  const dispose = () => { for (const document of documents) document.dispose(); };
  let firstInput: number | undefined;
  const onInput = () => { firstInput ??= performance.now(); };
  const prepareTab = async (source: string, label: string, onInput?: () => void) => {
    const tab = mountDocument(root, source, onInput);
    documents.push(tab);
    await tab.opened;
    await firstVisibleFrame(tab.editor, label, performance.now());
    await tab.editor.livePreview.settled();
    return tab;
  };

  try {
    // Host work before the requested transition does not enter the sample.
    const retained = scenario === "switch-back" ? await prepareTab(source, marker, onInput) : undefined;
    if (retained) retained.root.style.display = "none";
    const previous = scenario === "first-edit" ? undefined : await prepareTab(otherSource, oldMarker);
    const start = performance.now();
    // The benchmark measures the component boundary, including disposal and
    // a new Worker for an unopened document, or revealing a retained view.
    previous?.dispose();
    if (previous) documents.splice(documents.indexOf(previous), 1);
    const target = retained ?? mountDocument(root, source, onInput);
    if (!retained) documents.push(target);
    target.root.style.removeProperty("display");
    const openReady = retained ? Promise.resolve(start) : target.opened.then(() => performance.now());
    const firstVisible = await firstVisibleFrame(target.editor, marker, start);
    const view = target.editor.input.view;
    view.dispatch({ selection: { anchor: 0 } });
    view.focus();
    const attemptAt = performance.now();

    return {
      dispose,
      retryIfDropped: async () => {
        if (firstInput !== undefined) return false;
        // Allow the baseline to finish its save even when the first input
        // was discarded. A retry is counted and reported separately.
        await openReady;
        if (firstInput !== undefined) return false;
        view.focus();
        return true;
      },
      finish: async (retried: boolean) => {
        const expected = "首" + source;
        const visible = firstVisibleFrame(target.editor, "首" + marker, start);
        // Capture save readiness before waiting for the visual frame.
        const save = target.editor.input.settled().then(async () => {
          const saveReady = performance.now();
          if (target.editor.confirmedValue !== expected || target.editor.revision !== 1) {
            throw new Error("first edit did not reach a saveable revision");
          }
          const saved = await verifySavedRevision(target.worker, target.editor.revision, expected);
          return { saveReady, saved };
        });
        const [inputPaint, { saveReady, saved }, editable] = await Promise.all([visible, save, openReady]);
        if (firstInput === undefined || target.editor.value !== expected ||
            view.state.selection.main.head !== 1 || target.errors.length > 0) {
          throw new Error("first edit or caret did not survive: " + target.errors.join("\n"));
        }
        return {
          visibleMs: firstVisible - start,
          openReadyMs: editable - start,
          firstAttemptMs: attemptAt - start,
          firstInputMs: firstInput - start,
          inputVisibleMs: inputPaint - start,
          saveReadyMs: saveReady - start,
          savedMs: saved - start,
          firstAttemptDropped: Number(retried),
          mountedLines: view.contentDOM.querySelectorAll(".cm-line").length,
        };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
