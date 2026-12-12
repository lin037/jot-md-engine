// Real Worker, input events, delayed image requests and long-document navigation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { connectCdp, findChrome, stopProcess, waitForChromePage, waitForEvaluation, waitForHttp } from "../support/browser-test-utils.mjs";

const port = Number(process.env.JOT_LIFECYCLE_PORT ?? 4355);
const origin = `http://127.0.0.1:${port}`;
const output = resolve(process.env.JOT_LIFECYCLE_REPORT ?? "dist/editor-image-readiness-report");
const profile = mkdtempSync(resolve(tmpdir(), "jot-image-readiness-"));
const evidence = {};
const release = new Map();
const responses = new Set();
const assets = createServer((request, response) => {
  const key = new URL(request.url, "http://localhost").pathname;
  const send = () => {
    if (key.endsWith("missing.svg")) {
      response.writeHead(404, { "content-type": "text/plain" }).end("Image missing");
      return;
    }
    response.writeHead(200, {
      "content-type": "image/svg+xml",
      "cache-control": "max-age=600",
    });
    const preview = key.endsWith("preview-large.svg");
    const width = preview ? 1400 : 400, height = preview ? 900 : 200;
    response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="teal"/></svg>`);
  };
  if (!key.includes("delayed") || responses.has(key)) send();
  else {
    if (!release.has(key)) release.set(key, []);
    release.get(key).push(send);
  }
});
const ready = assets.listen(0, "127.0.0.1");
let server, chrome, c;
mkdirSync(output, { recursive: true });
const cases = process.argv.slice(2);
try {
  await once(ready, "listening");
  const imageOrigin = `http://127.0.0.1:${assets.address().port}`;
  server = spawn(resolve("node_modules/.bin/vite"), ["--config", "apps/demo/vite.config.mjs", "--port", String(port), "--strictPort"], { stdio: "ignore" });
  await waitForHttp(origin, 15_000);
  const url = `${origin}/@fs${resolve("scripts/browser/support/editor-browser-fixture.html")}`;
  chrome = spawn(process.env.CHROME_BIN ?? findChrome(), ["--headless=new", "--no-first-run", "--disable-background-networking",
    "--disable-renderer-backgrounding", "--remote-debugging-port=0", `--user-data-dir=${profile}`, url], { stdio: ["ignore", "ignore", "pipe"] });
  c = await connectCdp(await waitForChromePage(chrome, profile, 0, url));
  await c.command("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
  const wait = (expression, timeout = 40_000) => waitForEvaluation(c, expression, timeout);
  const evaluate = expression => c.evaluate(expression);
  const frames = () => evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await wait("document.readyState==='complete' && document.title==='Jot native component integration fixture'");
  await evaluate(`(async()=>{
    const {MarkdownEditor, createHeadingFoldPlugin} = await import(${JSON.stringify("/@fs" + resolve("packages/editor/src/index.ts"))});
    const {mountOutline} = await import(${JSON.stringify("/@fs" + resolve("packages/editor/src/plugins/outline.ts"))});
    window.startEditor = (source, mode, held) => {
      window.editor?.dispose();
      window.worker?.terminate();
      window.outline?.dispose();
      const root=document.createElement("section"), navigation=document.createElement("aside");
      const shell=document.createElement("main");
      root.style.cssText="width:820px;height:680px";
      navigation.style.cssText="width:230px;height:680px";
      shell.style.cssText="display:flex;gap:12px";
      root.id="probe-editor";
      shell.append(root,navigation);
      document.body.replaceChildren(shell);
      window.worker=new Worker("/src/worker.ts",{type:"module"});
      window.probe={outgoing:[],incoming:[],errors:[],ready:false,queued:[]};
      const callbacks=new Map();
      const endpoint={
        postMessage(request) {
          probe.outgoing.push(request.body.type);
          if (request.body.type === "project" && request.body.projection.slices.some(slice=>slice.axis==="document-images")) {
            probe.imageQueries=(probe.imageQueries??0)+1;
          }
          if (held.open && request.body.type==="open-document") {
            probe.open=()=>worker.postMessage(request);
            return;
          }
          if (held.apply && request.body.type==="apply-transaction") {
            probe.transactions.push(request);
            return;
          }
          worker.postMessage(request);
        },
        addEventListener(type, listener) {
          const wrapped=event=>{
            if(type==="message"&&event.data.body)probe.incoming.push(event.data.body.type);
            if(type==="message"&&held.analysis&&event.data.body?.type==="analysis-state-changed"){
              probe.queued.push(()=>listener(event));
            }else listener(event);
          };
          callbacks.set(listener, wrapped);
          worker.addEventListener(type,wrapped);
        },
        removeEventListener(type,listener){worker.removeEventListener(type,callbacks.get(listener));callbacks.delete(listener)}
      };
      probe.transactions=[];
      probe.releaseAnalysis=()=>{
        held.analysis=false;
        for(const deliver of probe.queued.splice(0))deliver();
      };
      probe.holdTransactions=()=>{held.apply=true};
      probe.releaseTransactions=()=>{
        held.apply=false;
        for(const request of probe.transactions.splice(0))worker.postMessage(request);
      };
      window.editor=new MarkdownEditor({root,mode,input:{readOnly:held.readOnly ?? false},plugins:[createHeadingFoldPlugin()],
        session:{endpoint,source,documentId:"image-readiness",generation:1,
          syntaxProfile:{id:"default",version:1,enabledExtensions:[{id:"html-inline",version:"1.0.0"}]}},
        onError:error=>probe.errors.push(String(error))});
      window.view=editor.input.view;
      editor.open().then(()=>{probe.ready=true}).catch(error=>probe.errors.push(String(error)));
      window.addOutline=()=>{window.outline=mountOutline(navigation,editor)};
    };
    window.loadState=()=>({ready:probe.ready,readOnly:view.state.readOnly,editable:view.contentDOM.isContentEditable,
      analysis:editor.session.adapter.analysis?.state,head:view.state.selection.main.head,
      source:view.state.doc.sliceString(0,90),confirmed:editor.confirmedValue.slice(0,90),
      outgoing:probe.outgoing.slice(),errors:probe.errors.slice()});
  })()`);

  if (cases.length === 0 || cases.includes("startup")) {
    const first = "First editable sentence";
    const source = first + "\n\n" + "background material, text and metadata\n\n".repeat(28_000);
    await evaluate(`startEditor(${JSON.stringify(source)},"live-preview",{open:true,analysis:true,apply:true})`);
    await wait(`!!probe.open&&view.contentDOM.textContent.includes(${JSON.stringify(first)})`);
    const before = await evaluate("loadState()");
    const point = await evaluate(`(()=>{const r=view.coordsAtPos(2);return{x:r.left,y:(r.top+r.bottom)/2}})()`);
    for (const type of ["mousePressed", "mouseReleased"]) await c.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...point });
    const firstCaret = await evaluate("view.state.selection.main.head");
    assert(firstCaret > 0 && firstCaret < first.length, "pointer can position the caret while opening");
    for (const text of ["1", "2", "3"]) await c.command("Input.insertText", { text });
    const duringOpen = await evaluate("loadState()");
    const earlyExpected = source.slice(0, firstCaret) + "123" + source.slice(firstCaret);
    evidence.startup = { before, duringOpen };
    assert.equal(before.ready, false);
    assert.equal(duringOpen.source, earlyExpected.slice(0, 90), "input appears on the visible document while open is held");
    assert.equal(duringOpen.head, firstCaret + 3);
    assert.deepEqual(duringOpen.outgoing, ["open-document"], "the Worker receives no transaction before the document exists");
    const apiBeforeOpen = await evaluate(`(()=>{
      try { editor.setValue("unexpected early edit"); } catch(error) { return error.message; }
      return null;
    })()`);
    assert.equal(apiBeforeOpen, "call MarkdownEditor.open() before editing");
    evidence.startup = { before, duringOpen, apiBeforeOpen };
    await evaluate("editor.input.settled().then(()=>{probe.saved=editor.confirmedValue}).catch(error=>probe.errors.push(String(error)));void 0");
    assert.equal(await evaluate("probe.saved === undefined"), true, "saving waits for the pending edit");
    await evaluate("probe.open();delete probe.open");
    await wait("probe.ready&&probe.transactions.length===1");
    const readyPending = await evaluate("loadState()");
    assert.equal(readyPending.readOnly, false);
    assert.equal(readyPending.analysis, "pending");
    assert.equal(readyPending.head, firstCaret + 3);
    await evaluate("probe.releaseTransactions()");
    await wait(`probe.saved===${JSON.stringify(earlyExpected)}`, 60_000);
    assert.equal(await evaluate('editor.executeCommand("history.undo")'), true);
    await wait(`editor.confirmedValue===${JSON.stringify(source)}`);
    assert.equal(await evaluate('editor.executeCommand("history.redo")'), true);
    await wait(`editor.confirmedValue===${JSON.stringify(earlyExpected)}`);
    await evaluate("probe.holdTransactions()");
    const location = firstCaret + 3;
    await evaluate(`view.focus();view.dispatch({selection:{anchor:${location}}})`);
    for (const text of ["甲", "乙", "丙"]) await c.command("Input.insertText", { text });
    const rapid = await evaluate("loadState()");
    const expected = earlyExpected.slice(0, location) + "甲乙丙" + earlyExpected.slice(location);
    evidence.startup = { ...evidence.startup, readyPending, rapid };
    assert.equal(rapid.source, expected.slice(0, 90), "typing is visible while the worker is held");
    await evaluate("probe.releaseTransactions();probe.releaseAnalysis()");
    await wait("editor.confirmedValue===view.state.doc.toString()", 90_000);
    evidence.startup.confirmed = await evaluate("loadState()");
    assert.equal(await evaluate(`view.state.doc.toString()===${JSON.stringify(expected)}`), true);
    assert.equal(evidence.startup.confirmed.head, location + 3);
    assert.deepEqual(evidence.startup.confirmed.errors, []);
    await wait("editor.session.adapter.analysis?.state==='complete'", 90_000);
    evidence.startup.settled = await evaluate("loadState()");
    await evaluate("startEditor('Read only source','live-preview',{open:true,readOnly:true})");
    await wait("!!probe.open");
    await evaluate("view.focus()");
    await c.command("Input.insertText", { text: "x" });
    assert.equal(await evaluate("view.state.doc.toString()"), "Read only source");
    await evaluate("probe.open();delete probe.open");
    await wait("probe.ready");
    assert.equal(await evaluate("view.state.readOnly"), true);
  }

  if (cases.length === 0 || cases.includes("preview")) {
    const destination = imageOrigin + "/preview-large.svg";
    const markdown = `<img src="${destination}" width="240" alt="diagram">`;
    const nextMarkdown = `![offscreen](${imageOrigin}/offscreen.svg "original title")`;
    const source = "before\n\n" + markdown + "\n\n" +
      "separate paragraph and some editable text\n\n".repeat(140) + nextMarkdown;
    const image = 'img.jot-image[alt="diagram"]';
    const trigger = ".jot-image-preview-trigger";
    const dialog = "dialog.jot-image-preview";
    const visibleDialog = `!!document.querySelector('${dialog}[open]')`;
    const point = selector => evaluate(`(() => {
      const box=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return {x:box.left+box.width/2,y:box.top+box.height/2};
    })()`);
    const click = async selector => {
      const position = await point(selector);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await c.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...position });
      }
    };
    const pressEscape = async () => {
      for (const type of ["keyDown", "keyUp"]) {
        await c.command("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape" });
      }
      await wait("!(" + visibleDialog + ")", 3000);
    };
    const start = async mode => {
      await evaluate(`startEditor(${JSON.stringify(source)},${JSON.stringify(mode)},{})`);
      await wait(`probe.ready&&document.querySelector(${JSON.stringify(image)})?.naturalWidth>0`);
    };

    const showTrigger = async () => {
      await c.command("Input.dispatchMouseEvent", { type:"mouseMoved", x:4, y:4 });
      await c.command("Input.dispatchMouseEvent", { type:"mouseMoved", ...await point(image) });
      await wait(`document.querySelector('${trigger}')?.hidden===false`, 3500);
      const geometry = await evaluate(`(() => {
        const photo=document.querySelector(${JSON.stringify(image)}).getBoundingClientRect();
        const button=document.querySelector('${trigger}').getBoundingClientRect();
        return {left:photo.left,right:photo.right,top:photo.top,bottom:photo.bottom,
          buttonLeft:button.left,buttonRight:button.right,buttonTop:button.top,buttonBottom:button.bottom};
      })()`);
      assert(geometry.buttonRight <= geometry.right && geometry.buttonLeft >= geometry.left &&
        geometry.buttonTop >= geometry.top && geometry.buttonBottom <= geometry.bottom, "preview icon stays inside the image");
      assert(geometry.right - geometry.buttonRight <= 9, "preview icon hugs the top-right corner");
      const start = await point(image), end = await point(trigger);
      for (let step = 1; step <= 8; step++) {
        await c.command("Input.dispatchMouseEvent", {type:"mouseMoved",
          x:start.x+(end.x-start.x)*step/8,y:start.y+(end.y-start.y)*step/8});
      }
      assert.equal(await evaluate(`document.querySelector('${trigger}').hidden`), false,
        "pointer motion from the image to its preview icon preserves hover");
    };

    await start("preview");
    await click(image);
    assert.equal(await evaluate(visibleDialog), false, "read-only image clicks retain their behavior");

    await start("live-preview");
    await evaluate("view.focus()");
    const before = await evaluate("view.state.selection.main.head");
    const scroll = await evaluate("view.scrollDOM.scrollTop");
    assert.equal(await evaluate("!!view.contentDOM.querySelector('img[alt=offscreen]')"), false);
    assert.equal(await evaluate("probe.imageQueries??0"), 0, "editing never builds the image list");
    await evaluate(`Object.defineProperty(navigator,"clipboard",{configurable:true,
      value:{writeText:async text=>{window.copiedImageSource=text}}})`);
    await showTrigger();
    await click(trigger);
    await wait(visibleDialog, 3500);
    await wait(`document.querySelector('${dialog} img')?.naturalWidth===1400 &&
      document.querySelector('${dialog} .jot-image-preview__size').disabled===false`);
    assert.equal(await evaluate(`document.querySelector('${dialog} img').src`), destination);
    assert.equal(await evaluate(`document.querySelector('${dialog} .jot-image-preview__viewport').scrollWidth ===
      document.querySelector('${dialog} .jot-image-preview__viewport').clientWidth`), true, "fit mode fits horizontally");
    await click(".jot-image-preview__size");
    assert.equal(await evaluate(`document.querySelector('${dialog} .jot-image-preview__viewport').scrollWidth>` +
      `document.querySelector('${dialog} .jot-image-preview__viewport').clientWidth`), true, "original size can be scrolled");
    const originalWidth = await evaluate(`document.querySelector('${dialog} img').width`);
    await click(".jot-image-preview__zoom-in");
    assert((await evaluate(`document.querySelector('${dialog} img').width`)) > originalWidth);
    await click(".jot-image-preview__zoom-out");
    assert(Math.abs(await evaluate(`document.querySelector('${dialog} img').width`) - originalWidth) <= 1);
    await wait("document.querySelector('.jot-image-preview__next').disabled===false");
    assert.equal(await evaluate("document.querySelector('.jot-image-preview__count').textContent"), "1 / 2");
    await click(".jot-image-preview__next");
    await wait(`document.querySelector('${dialog} img')?.alt==='offscreen' &&
      document.querySelector('${dialog} img')?.hidden===false`);
    assert.equal(await evaluate("document.querySelector('.jot-image-preview__count').textContent"), "2 / 2");
    await click(".jot-image-preview__copy");
    await wait(`window.copiedImageSource===${JSON.stringify(nextMarkdown)}`);
    for (const type of ["keyDown", "keyUp"]) {
      await c.command("Input.dispatchKeyEvent", { type, key:"ArrowLeft", code:"ArrowLeft" });
    }
    await wait(`document.querySelector('${dialog} img')?.alt==='diagram' &&
      document.querySelector('${dialog} img')?.hidden===false`);
    await click(".jot-image-preview__copy");
    await wait(`window.copiedImageSource===${JSON.stringify(markdown)}`);
    assert.equal(await evaluate("probe.imageQueries"), 1);
    assert.equal(await evaluate("editor.session.adapter.projection.totalChildren('0','document-images')"), 0,
      "the image list stays out of the editing projection");
    assert.equal(await evaluate("view.scrollDOM.scrollTop"), scroll, "navigating offscreen images leaves editing scroll alone");
    assert.equal(await evaluate("editor.value"), source);
    await pressEscape();
    await wait("view.hasFocus");
    assert.equal(await evaluate("view.state.selection.main.head"), before, "opening preview preserves the editing caret");

    await click(image);
    await wait(`view.contentDOM.textContent.includes(${JSON.stringify(markdown)})`, 3500);
    assert.equal(await evaluate(visibleDialog), false, "clicking the rendered image still enters source");
    await click(image);
    assert.equal(await evaluate(visibleDialog), false, "clicking the image beside its source still edits");
    await showTrigger();
    await click(trigger);
    await wait(visibleDialog, 3500);
    assert.equal(await evaluate("editor.value"), source, "image preview never changes Markdown");
    await click(".jot-image-preview__close");
    await wait("!(" + visibleDialog + ")", 3000);
    await wait(`view.hasFocus&&view.contentDOM.textContent.includes(${JSON.stringify(markdown)})`);
    evidence.imagePreview = { passed:true, mode:"live-preview" };
  }

  if (cases.length === 0 || cases.includes("images")) {
    const place = "lead sentence, virtual text and width measurement; ".repeat(2) + "\n\n";
    const img = (path, alt, attributes) => `<img src="${imageOrigin}/${path}" alt="${alt}" ${attributes}>`;
    for (const mode of ["preview", "live-preview"]) {
      const fixed = img(`${mode}-delayed-fixed.svg`, "fixed", 'width="120" height="60" class="badge"');
      const responsive = img(`${mode}-delayed-width.svg`, "responsive", 'width="90" style="width: 50%; max-width: 170px; height: auto"');
      const compared = img(`${mode}-delayed-width.svg`, "same-resource", 'style="width: 96px; height: 48px"');
      const broken = img("missing.svg", "missing", 'style="width: 100px; height: 50px"');
      const source = `# Start\n\n${place.repeat(5600)}${fixed}\n\n${responsive}\n\n# Jump Marker\n\n${compared}\n\n${broken}\n\n${place.repeat(5300)}# End Marker\n\nend`;
      assert(Buffer.byteLength(source) > 1024 * 1024);
      await evaluate(`startEditor(${JSON.stringify(source)},${JSON.stringify(mode)},{})`);
      await wait("probe.ready&&editor.session.adapter.analysis?.state==='complete'", 90_000);
      await evaluate("addOutline(); (()=>{const style=document.createElement('style');style.textContent='[data-jot-image-class~=badge]{opacity:.75}';document.head.append(style)})()");
      const heading = text => `[...document.querySelectorAll('h1,.cm-line')].find(node=>node.textContent.replace(/^#\\s*/,'')===${JSON.stringify(text)})`;
      const jump = async text => {
        await wait("document.querySelectorAll('aside button[role=treeitem]').length===3");
        const clicked = await evaluate(`(()=>{const item=[...document.querySelectorAll('aside button,aside [role=treeitem]')].find(node=>node.textContent.trim()===${JSON.stringify(text)});if(!item)return false;item.click();return true})()`);
        assert(clicked, `missing outline item: ${text}`);
        await wait(`(()=>{const h=${heading(text)};return !!h&&h.getBoundingClientRect().bottom>0&&h.getBoundingClientRect().top<680})()`);
        return clicked;
      };
      const clearResponse = async path => {
        const key = "/" + path;
        for (let retry = 0; !release.has(key) && retry < 100; retry++) await new Promise(resolve => setTimeout(resolve, 100));
        assert(release.has(key), `image request never arrived: ${key}`);
        responses.add(key);
        for (const send of release.get(key)) send();
        release.delete(key);
      };
      const read = () => evaluate(`(()=>{
        const target=${heading("Jump Marker")}, rect=target?.getBoundingClientRect();
        const scroller=${mode === "preview" ? "document.querySelector('.jot-editor-surface')" : "view.scrollDOM"};
        return { y:rect?.top,scroll:scroller.scrollTop,total:scroller.scrollHeight,
          images:[...document.querySelectorAll("img[data-jot-html-image]")].map(img=>{
            const r=img.getBoundingClientRect();return {alt:img.alt,width:r.width,height:r.height,loaded:img.complete&&img.naturalWidth>0,completed:img.complete,opacity:getComputedStyle(img).opacity};
          })};
      })()`);
      const report = evidence[mode] = { bytes: Buffer.byteLength(source) };
      report.outline = await jump("Jump Marker");
      await wait("!!document.querySelector('img[alt=responsive]') && document.querySelector('img[alt=missing]')?.complete===true");
      await frames();
      report.before = await read();
      await evaluate(`(()=>{
        window.loadingFrames=[];window.afterFrame=[];window.track=true;
        const position=()=>(${heading("Jump Marker")})?.getBoundingClientRect().top??null;
        requestAnimationFrame(function sample(){
          if(!track)return;
          loadingFrames.push(position());
          setTimeout(()=>{if(track)afterFrame.push(position())},0);
          requestAnimationFrame(sample);
        });
      })()`);
      await clearResponse(`${mode}-delayed-fixed.svg`);
      await wait("document.querySelector('img[alt=fixed]')?.complete===true");
      await frames();
      report.fixedLoaded = await read();
      await clearResponse(`${mode}-delayed-width.svg`);
      await wait("[...document.querySelectorAll('img[alt=fixed],img[alt=responsive],img[alt=same-resource]')].filter(img=>img.complete&&img.naturalWidth>0).length===3");
      await wait(`Math.abs((${heading("Jump Marker")})?.getBoundingClientRect().top - ${report.before.y})<1`);
      await frames();
      report.after = await read();
      Object.assign(report, await evaluate("track=false;({loadingFrames,afterFrame})"));
      assert.equal(report.fixedLoaded.y, report.before.y, "explicit dimensions preserve the outline target on decode");
      assert(Math.abs(report.after.y - report.before.y) < 1, "the settled outline target must stay aligned");
      // RAF can see the new image box before browser measurement updates the
      // scroll position. Verify the heading after the frame has finished.
      assert(report.afterFrame.length > 0 && report.afterFrame.every(y =>
        y !== null && Math.abs(y - report.before.y) <= 2), `visible outline target shifted in ${mode}`);
      assert.deepEqual(report.after.images.find(image => image.alt === "missing"), {
        alt: "missing", width: 100, height: 50, loaded: false, completed: true, opacity: "1",
      });
      assert.deepEqual(report.before.images.find(image => image.alt === "fixed"), {
        alt: "fixed", width: 120, height: 60, loaded: false, completed: false, opacity: "0.75",
      });
      for (const [alt, width, height] of [["fixed",120,60],["responsive",170,85],["same-resource",96,48],["missing",100,50]]) {
        const item = report.after.images.find(image => image.alt === alt);
        assert(item && Math.abs(item.width-width)<1 && Math.abs(item.height-height)<1, JSON.stringify({ mode, item, width, height }));
      }
      await jump("End Marker");
      await wait("!document.querySelector('img[alt=responsive]')");
      report.returnOutline = await jump("Jump Marker");
      await wait(`(() => {
        const images = [...document.querySelectorAll("img[data-jot-html-image]")];
        return images.length === 4 && images.every(image => image.complete);
      })()`);
      await frames();
      report.returned = await read();
      assert.deepEqual(report.returned.images, report.after.images, "image geometry survives re-entry");
      assert.equal(await evaluate(`editor.confirmedValue===${JSON.stringify(source)}`), true);
      await evaluate("document.querySelector('#probe-editor').style.width='310px'");
      await jump("Jump Marker");
      const responseWidth = "document.querySelector('img[alt=responsive]')?.getBoundingClientRect().width";
      await wait(`${responseWidth}>75&&${responseWidth}<160`);
      report.narrow = await read();
      const scaled = report.narrow.images.find(image => image.alt === "responsive");
      assert(Math.abs(scaled.height-scaled.width/2)<1, "percentage width keeps the image aspect ratio on resize");
      assert.deepEqual(await evaluate("probe.errors"), []);
    }
  }
  console.log("Editor image and readiness checks measured", resolve(output, "report.json"));
} catch (error) {
  evidence.error = String(error.stack ?? error);
  throw error;
} finally {
  writeFileSync(resolve(output, "report.json"), JSON.stringify(evidence, null, 2));
  c?.socket.close();
  await stopProcess(chrome);
  await stopProcess(server);
  assets.closeAllConnections();
  assets.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
