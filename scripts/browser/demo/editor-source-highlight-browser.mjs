import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { connectCdp, findChrome, stopProcess, waitForEvaluation, waitForHttp } from "../support/browser-test-utils.mjs";

const baseline = process.argv.includes("--baseline");
const production = baseline || process.argv.includes("--preview");
const port = Number(process.env.JOT_SOURCE_HIGHLIGHT_PORT ?? 4276);
const debugPort = Number(process.env.JOT_SOURCE_HIGHLIGHT_DEBUG_PORT ?? 9476);
const origin = `http://127.0.0.1:${port}`;
const profile = mkdtempSync(resolve(tmpdir(), "jot-source-highlight-"));
const output = resolve(process.env.JOT_SOURCE_HIGHLIGHT_REPORT ?? "dist/source-highlight-browser-report");
const fence = "```";
const formula = String.raw`\frac{x_1}{2} + \% % comment`;
const snippets = [
  "# Source highlighting",
  `${fence}ts\nconst label: string = "x😀"; // TypeScript\n${fence}`,
  `${fence}python\ndef value():\n    return 42 # Python\n${fence}`,
  `${fence}json\n{"ready": true}\n${fence}`,
  `$$\n${formula}\n$$`,
  `${fence}unknown\nconst unknown = 3;\n${fence}`,
  `> ${fence}js\n> let nested = "yes";\n> ${fence}`,
].join("\n\n");
const largeBlock = `${fence}js\n${'const huge = "kept";\n'.repeat(3000)}${fence}`;
const evidence = {};
let server, chrome, client;
try {
  server = spawn(resolve("node_modules/.bin/vite"), [...(production ? ["preview"] : []),
    "--config", "apps/demo/vite.config.mjs", "--port", String(port), "--strictPort"], { stdio: "ignore" });
  await waitForHttp(origin, 15_000);
  chrome = spawn(process.env.CHROME_BIN ?? findChrome(), ["--headless=new", "--no-first-run", "--disable-background-networking",
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, origin], { stdio: "ignore" });
  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 15_000);
  const pages = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(response => response.json());
  client = await connectCdp(pages.find(page => page.type === "page" && page.url === origin + "/").webSocketDebuggerUrl);
  await client.command("Emulation.setFocusEmulationEnabled", { enabled: true });
  await client.command("Emulation.setDeviceMetricsOverride", { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
  const evaluate = expression => client.evaluate(expression);
  const wait = (expression, timeout = 20_000) => waitForEvaluation(client, expression, timeout);
  const view = "document.querySelector('.cm-content').cmTile.root.view";
  const ready = "document.querySelector('#status').dataset.state==='complete'";
  const tokens = (selector, kind, text) => `Array.from(document.querySelectorAll(${JSON.stringify(selector + ' .jot-syntax-' + kind)})).some(token=>token.textContent===${JSON.stringify(text)})`;
  const mode = async value => {
    await evaluate(`(()=>{const select=document.querySelector('#mode'); select.value=${JSON.stringify(value)};
      select.dispatchEvent(new Event('change'));})()`);
    await wait(`document.querySelector('#editor-root').dataset.jotEditorMode===${JSON.stringify(value)}`);
  };
  const insert = (text, anchor = 0) => evaluate(`(()=>{
    const v=${view};
    v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(text)}},selection:{anchor:${anchor}},scrollIntoView:true});
  })()`);
  await wait("document.querySelector('#mode')?.disabled===false");
  evidence.initialLanguageAssets = await evaluate("performance.getEntriesByType('resource').filter(entry => /python|latex|lang-rust|lang-sql/i.test(new URL(entry.name).pathname)).map(entry=>entry.name)");
  assert.deepEqual(evidence.initialLanguageAssets, []);
  const screenshot = async name => {
    const image = await client.command("Page.captureScreenshot", { format: "png" });
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, name), Buffer.from(image.data, "base64"));
  };
  if (!baseline) {
    // Exercise the built-in Demo article before replacing its Markdown.
    await evaluate(`(()=>{
      const v=${view}, offset=v.state.doc.toString().indexOf("article { font-size");
      if (offset<0) throw new Error("The Demo CSS sample is missing");
      v.focus();v.dispatch({selection:{anchor:offset+1},scrollIntoView:true});
    })()`);
    await wait(`${ready} && ${tokens('.cm-content','type','article')} && ${tokens('.cm-content','name','font-size')}`);
    const cssColor = await evaluate(`(()=>{
      const token=[...document.querySelectorAll(".cm-content .jot-syntax-name")]
        .find(node=>node.textContent==="font-size");
      return getComputedStyle(token).color!==getComputedStyle(token.closest(".cm-line")).color;
    })()`);
    assert(cssColor, "the default Demo CSS sample has visible colors");
    if (production) {
      const assets = await evaluate(`performance.getEntriesByType("resource").map(entry=>new URL(entry.name).pathname)
        .filter(path=>path.startsWith("/assets/") && path.endsWith(".js"))`);
      const sources = assets.flatMap(path => {
        const map = resolve("dist/demo", path.slice(1) + ".map");
        return existsSync(map) ? JSON.parse(readFileSync(map, "utf8")).sources : [];
      });
      assert(!sources.some(path => /lang-rust|lang-sql|lang-python|legacy-modes.*(?:shell|dockerfile)/u.test(path)),
        "showing the first CSS fence does not load unrelated grammars");
      evidence.firstCssAssetCount = assets.length;
    }

    await screenshot("default-demo-css.png");

    const shellCommands = "pnpm install --frozen-lockfile\npnpm tauri dev";
    const extra = [
      "### 启动开发实例",
      `${fence}sh\n${shellCommands}\n${fence}`,
      `${fence}rs\nfn greet() { let value = "hello"; }\n${fence}`,
      `${fence}sql\nSELECT id FROM notes WHERE title = 'hello';\n${fence}`,
      `${fence}dockerfile\nFROM alpine\nRUN echo ready\n${fence}`,
    ].join("\n\n");
    await insert(extra);
    await wait(`${ready} && ${tokens('.cm-content','name','pnpm')} && ${tokens('.cm-content','name','--frozen-lockfile')}
      && ${tokens('.cm-content','keyword','fn')} && ${tokens('.cm-content','keyword','SELECT')} && ${tokens('.cm-content','keyword','FROM')}`);
    assert.equal(await evaluate(`${view}.state.doc.toString()`), extra);
    evidence.demoCSSAndShell = true;
    await screenshot("shell-and-other-languages.png");
    evidence.additionalLanguages = ["Rust", "SQL", "Dockerfile"];
    await insert(snippets);
    await wait(`${ready} && ${tokens('.cm-content','keyword','const')} && ${tokens('.cm-content','keyword','def')} &&
      ${tokens('.cm-content','keyword','true')} && ${tokens('.cm-content','keyword','let')}`);
    const nodeTokens = await evaluate(`Array.from(document.querySelectorAll('.cm-content [class*="jot-syntax-"]'), node=>node.textContent)`);
    assert(nodeTokens.includes('"x😀"'), "UTF-16 surrogate pairs survive coloring");
    const style = await evaluate(`(()=>{
      const token = document.querySelector(".cm-content .jot-syntax-keyword");
      const line = token.closest(".cm-line");
      const source = getComputedStyle(line), mark = getComputedStyle(token);
      return { changedColor: mark.color !== source.color, sameFont: mark.font === source.font };
    })()`);
    assert.deepEqual(style, { changedColor: true, sameFont: true });
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.cm-content .cm-line'))
      .find(line=>line.textContent.includes("const unknown"))?.querySelector('[class*="jot-syntax-"]') === null`),
      true, "unknown languages remain plain");
    await evaluate(`(()=>{const v=${view}, from=${snippets.indexOf("const label")};
      v.dispatch({changes:{from,to:from+5,insert:'let'}, selection:{anchor:from+3}});})()`);
    const editedSnippets = snippets.replace("const label", "let label");
    await wait(`${ready} && Array.from(document.querySelectorAll('.cm-content .jot-syntax-keyword'))
      .some(token=>token.textContent==="let" && token.closest('.cm-line')?.textContent.includes("label: string"))`);
    assert.equal(await evaluate(`${view}.state.doc.toString()`), editedSnippets);

    const formulaPosition = editedSnippets.indexOf(formula) + 2;
    await evaluate(`(()=>{const v=${view};v.focus();v.dispatch({selection:{anchor:${formulaPosition}},scrollIntoView:true});})()`);
    await wait(`${tokens('.cm-content','keyword','\\frac')} && ${tokens('.cm-content','keyword','\\%')} &&
      ${tokens('.cm-content','comment','% comment')}`);
    assert.equal(await evaluate(`${view}.state.selection.main.head`), formulaPosition, "coloring does not move the editor caret");

    await mode("source");
    await wait(`${tokens('.cm-content','keyword','\\frac')} && ${tokens('.cm-content','keyword','def')}`);
    await mode("preview");
    await wait(`${tokens('.jot-editor-surface','keyword','def')} && ${tokens('.jot-editor-surface','keyword','true')} &&
      !!document.querySelector('.jot-editor-surface .katex')`);
    assert.equal(await evaluate(`${view}.state.doc.toString()`), editedSnippets);
    evidence.sourceAndPreview = true;
    await mode("live-preview");
  }

  const measure = async (text, anchor, inspect = false) => {
    await insert(text, anchor);
    await wait(ready, 45_000);
    if (inspect && !baseline) {
      assert.equal(await evaluate(`document.querySelectorAll('.cm-content [class*="jot-syntax-"]').length`), 0,
        "an over-budget code block remains uncolored");
    }
    return evaluate(`(async()=>{
      const v=${view};v.focus();const samples=[];
      for(let i=0;i<25;i++){
        await new Promise(requestAnimationFrame);
        const t=performance.now();
        v.dispatch({changes:{from:${anchor},insert:'x'},userEvent:'input.type'});
        await new Promise(requestAnimationFrame);
        samples.push(performance.now()-t);
      }
      return samples.sort((a,b)=>a-b);
    })()`);
  };
  const body = "# Big document\n\n" + "A paragraph keeps the editing workload independent of code coloring.\n\n".repeat(15000);
  const largeSource = "# Budget\n\n" + largeBlock;
  // Warm the input and layout paths before measuring both cases on the same build.
  await measure("# Warm\n\nA plain paragraph.", 0);
  evidence.prose = await measure(body, 0);
  const small = "# Warm\n\n" + `${fence}js\nconst value = 1;\n${fence}`;
  if (!baseline) {
    await insert(small, small.indexOf("value"));
    await wait(`${ready} && ${tokens('.cm-content','keyword','const')}`);
  }
  evidence.smallCode = await measure(small, small.indexOf("value"));
  evidence.largeCode = await measure(largeSource, largeSource.indexOf("huge"), true);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, baseline ? "baseline.json" : "report.json"), JSON.stringify(evidence, null, 2));
  console.log(`Source highlighting browser checks passed: ${output}`);
} finally {
  client?.socket.close();
  await stopProcess(chrome);
  await stopProcess(server);
  rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
