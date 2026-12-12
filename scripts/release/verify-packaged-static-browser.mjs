import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build, preview } from "vite";
import { installScrollProbe, verifyScrollContinuity } from "../browser/layout/editor-scroll-continuity-browser.mjs";
import {
  connectCdp, findChrome, stopProcess, waitForChromePage, waitForEvaluation,
} from "../browser/support/browser-test-utils.mjs";

export async function verifyPackagedBrowser(consumer) {
  copyFileSync(new URL("./verify-packaged-static.mjs", import.meta.url), resolve(consumer, "static-test.mjs"));
  mkdirSync(resolve(consumer, "public"), { recursive: true });
  copyFileSync(new URL("../../apps/demo/public/pretext-layout.svg", import.meta.url), resolve(consumer, "public/pretext-layout.svg"));
  writeFileSync(resolve(consumer, "index.html"), `<!doctype html><meta charset="utf-8">
<body style="margin:0"></body>
<script type="module" src="/static-test.mjs"></script>
<script type="module" src="/scroll-test.mjs"></script>`);
  writeFileSync(resolve(consumer, "scroll-test.mjs"), `import { MarkdownEditor } from "@jot-md/editor";
import ScrollWorker from "./static-worker.mjs?worker";
(${installScrollProbe})(MarkdownEditor, () => new ScrollWorker());
`);
  writeFileSync(resolve(consumer, "static-worker.mjs"), `import { bootstrapEditorWorker } from "@jot-md/editor/worker";
await bootstrapEditorWorker({ endpoint: self, loadWasm: () => import("@jot-md/editor/wasm") });
`);

  const config = { root: consumer, configFile: false, logLevel: "warn", worker: { format: "es" } };
  await build(config);
  let imageRequested = false;
  const server = await preview({
    ...config,
    preview: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "pending-fixture-image",
      configurePreviewServer(previewServer) {
        previewServer.middlewares.use("/pending-image.svg", (_request, response) => {
          imageRequested = true;
          response.writeHead(200, { "Content-Type": "image/svg+xml" });
          response.flushHeaders();
        });
      },
    }],
  });

  let chrome, client;
  try {
    const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
    const profile = resolve(consumer, "chrome-profile");
    chrome = spawn(process.env.CHROME_BIN ?? findChrome(), [
      "--headless=new", "--no-first-run", "--disable-background-networking",
      "--remote-debugging-port=0", `--user-data-dir=${profile}`, url,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    client = await connectCdp(await waitForChromePage(chrome, profile, 0, url));
    await waitForEvaluation(client, 'typeof window.runStaticChecks === "function"', 10_000);
    const checks = await client.evaluate("window.runStaticChecks()");
    assert.ok(imageRequested, "the browser must request the image left pending by the preview server");
    for (const check of checks) console.log(`ok - installed static renderer: ${check}`);
    await waitForEvaluation(client, 'typeof window.scrollProbe === "object"', 10_000);
    await verifyScrollContinuity(client);
  } finally {
    client?.socket.close();
    await stopProcess(chrome);
    server.httpServer.closeAllConnections();
    await server.close();
  }
}
