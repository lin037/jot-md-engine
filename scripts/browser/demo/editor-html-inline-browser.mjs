import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { connectCdp, findChrome, stopProcess, waitForEvaluation, waitForHttp } from "../support/browser-test-utils.mjs";

const port = Number(process.env.JOT_HTML_BROWSER_PORT ?? 4274);
const debugPort = Number(process.env.JOT_HTML_BROWSER_DEBUG_PORT ?? 9474);
const origin = `http://127.0.0.1:${port}`;
const profile = mkdtempSync(resolve(tmpdir(), "jot-html-inline-"));
const imageAddress = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="teal"/></svg>');
const first = `<img src="${imageAddress}" alt="固定宽度" width="90" height="45" style="width: 120px; height: auto" class="badge jot-table-cell" fetchpriority="high">`;
const second = `<img src="${imageAddress}" alt="响应宽度" width="150" style="width: 50%; max-width: 95px">`;
const source = [
  "# 定位",
  "A<br ><br/><br><BR>B</br> `<br>`",
  "- 项目<br/>列表第二行",
  "| 内容 | 状态 |\n| --- | --- |\n| 甲😀<br/>乙 | 正常 |",
  first,
  second,
  "末尾",
].join("\n\n");

let server, chrome, client;
try {
  server = spawn(resolve("node_modules/.bin/vite"), ["--config", "apps/demo/vite.config.mjs", "--port", String(port), "--strictPort"], { stdio: "ignore" });
  await waitForHttp(origin, 15_000);
  chrome = spawn(process.env.CHROME_BIN ?? findChrome(), ["--headless=new", "--no-first-run", "--disable-background-networking",
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, origin], { stdio: "ignore" });
  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 15_000);
  const pages = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(response => response.json());
  client = await connectCdp(pages.find(page => page.type === "page" && page.url.includes(`:${port}`)).webSocketDebuggerUrl);
  await client.command("Emulation.setFocusEmulationEnabled", { enabled: true });
  await client.command("Emulation.setDeviceMetricsOverride", { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
  const evaluate = expression => client.evaluate(expression);
  const wait = (expression, timeout = 20_000) => waitForEvaluation(client, expression, timeout);
  const view = "document.querySelector('.cm-content').cmTile.root.view";
  const ready = "document.querySelector('#status').dataset.state==='complete'";
  const mode = async (value) => {
    await evaluate(`(()=>{const mode=document.querySelector('#mode'); mode.value=${JSON.stringify(value)}; mode.dispatchEvent(new Event('change'))})()`);
  };
  const inside = source.indexOf("<br/>乙") + 3;
  await wait("document.querySelector('#mode')?.disabled===false");
  await evaluate(`(()=>{const v=${view};v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(source)}},selection:{anchor:0}})})()`);
  await wait(`${ready} && document.querySelectorAll('.cm-content br[data-jot-kind="inline-break"]').length===6`);
  const geometry = await evaluate(`(()=>{
    const v=${view}, from=v.state.doc.toString().indexOf('A<br >'), end=v.state.doc.toString().indexOf('B</br>');
    const a=v.coordsAtPos(from), b=v.coordsAtPos(end+1);
    return {logicalLine:v.state.doc.lineAt(from).number===v.state.doc.lineAt(end).number, height:b.top-a.top};
  })()`);
  assert(geometry.logicalLine && geometry.height > 65, JSON.stringify(geometry));
  assert.equal(await evaluate(`${view}.state.doc.toString()`), source);
  assert.equal(await evaluate("document.querySelectorAll('.jot-table-grid-body .jot-table-cell').length"), 2);
  const firstBreak = source.indexOf("<br >");
  await evaluate(`${view}.dispatch({selection:{anchor:${firstBreak + 1}}})`);
  await wait(`document.querySelector('.cm-content .jot-live-preview-active-line')?.textContent.includes('<br >') ||
    [...document.querySelectorAll('.cm-content .jot-live-preview-active-line')].some(line => line.textContent.includes('<br >'))`);
  await evaluate(`(()=>{const v=${view}; v.focus(); v.dispatch({selection:{anchor:${inside}}})})()`);
  await wait("document.querySelector('[data-jot-table-inline-source]')?.textContent==='<br/>'");
  await client.command("Input.insertText", { text: " " });
  const edited = source.slice(0, inside) + " " + source.slice(inside);
  await wait(`${ready} && ${view}.state.doc.toString()===${JSON.stringify(edited)}`);
  assert.equal(await evaluate("document.querySelectorAll('.jot-table-grid-body .jot-table-cell').length"), 2);
  const modifiers = await evaluate("/Mac|iPhone|iPad/u.test(navigator.platform) ? 4 : 2");
  for (const type of ["keyDown", "keyUp"]) {
    await client.command("Input.dispatchKeyEvent", { type, key: "z", code: "KeyZ", modifiers, windowsVirtualKeyCode: 90 });
  }
  await wait(`${ready} && ${view}.state.doc.toString()===${JSON.stringify(source)}`);
  await evaluate(`${view}.dispatch({selection:{anchor:0}})`);
  await wait("!document.querySelector('[data-jot-table-inline-source]')");
  await mode("preview");
  await wait("!!document.querySelector('.jot-markdown-editor[data-jot-mode=preview], .jot-editor-surface')");
  await wait("document.querySelectorAll('.jot-editor-surface br[data-jot-kind=inline-break]').length>=5");
  await evaluate(`(()=>{const style=document.createElement('style');style.textContent='[data-jot-image-class~="badge"]{opacity:.8}';document.head.append(style)})()`);
  const readImages = `()=>[...document.querySelectorAll('.jot-editor-surface img[data-jot-html-image]')].map(img=>{
    const rect=img.getBoundingClientRect();
    return {alt:img.alt,width:rect.width,height:rect.height, loaded:img.complete&&img.naturalWidth===300,
      classes:img.dataset.jotImageClass, opacity:getComputedStyle(img).opacity, rawClass:img.classList.contains('jot-table-cell'), forwarded:img.hasAttribute('fetchpriority')};
  })`;
  await wait(`(${readImages})().length===2 && (${readImages})().every(img=>img.loaded)`);
  const images = await evaluate(`(${readImages})()`);
  assert.equal(images[0].width, 120);
  assert.equal(images[0].height, 60);
  assert.equal(images[1].width, 95);
  assert.equal(images[0].classes, "badge jot-table-cell");
  assert.equal(images[0].opacity, "0.8");
  assert.equal(images[0].rawClass, false);
  assert.equal(images[0].forwarded, false);
  console.log("HTML inline browser checks passed", { geometry, images });
} finally {
  client?.socket.close();
  await stopProcess(chrome);
  await stopProcess(server);
  rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
