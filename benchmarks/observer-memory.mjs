import assert from "node:assert/strict";
import { EditorEventObserver } from "../packages/editor/dist/observability/index.js";

if (!global.gc) throw new Error("Run with node --expose-gc benchmarks/observer-memory.mjs");
const count = 20;
const length = 1024 * 1024;

function feed(observer) {
  for (let version = 1; version <= count; version++) {
    // Allocate distinct, flat ASCII strings. No editor, undo stack or document model owns them.
    const insert = Buffer.alloc(length, 64 + version).toString("utf8");
    observer.acceptInput({
      version, origin: "paste", userEvent: "input.paste",
      edits: [{ range: { from: 0, to: 0 }, insert }],
      selectionBefore: { anchor: 0, head: 0 },
      selectionAfter: { anchor: length, head: length },
    });
  }
}

function sample(detail) {
  const observer = new EditorEventObserver({ detail });
  global.gc();
  const before = process.memoryUsage().heapUsed;
  feed(observer);
  global.gc();
  const heapDeltaBytes = process.memoryUsage().heapUsed - before;
  const events = observer.snapshot;
  const insertedUtf16 = events.reduce((total, event) => total + event.metrics.insertedUtf16, 0);
  const retainedEditUtf16 = events.reduce((total, event) => total + (event.edits?.[0].insert.length ?? 0), 0);
  assert.equal(events.length, count);
  assert.equal(insertedUtf16, length * count);
  assert.equal(retainedEditUtf16, detail === "full" ? insertedUtf16 : 0);
  observer.dispose();
  return { detail, heapDeltaBytes, events: events.length, insertedUtf16, retainedEditUtf16 };
}

console.log(JSON.stringify(Array.from({ length: 3 }, () => ["full", "summary"].map(sample)), null, 2));
