// Regress page-level scrolling and real Mermaid staging, including source edit.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { connectCdp, findChrome, stopProcess, waitForEvaluation, waitForHttp } from '../support/browser-test-utils.mjs';

const port = Number(process.env.JOT_MERMAID_VIEWPORT_PORT ?? 4272);
const debugPort = Number(process.env.JOT_MERMAID_VIEWPORT_DEBUG_PORT ?? 9472);
const production = process.env.JOT_MERMAID_VIEWPORT_PREVIEW === '1' || process.argv.includes('--preview');
const output = resolve(process.env.JOT_MERMAID_VIEWPORT_REPORT ?? (production ? 'dist/mermaid-viewport-production-browser-report' : 'dist/mermaid-viewport-browser-report'));
const profile = mkdtempSync(resolve(tmpdir(), 'jot-mermaid-viewport-'));
mkdirSync(output, { recursive: true });
let server, chrome, client;
const evidence = [], errors = [];
const fence = '```';
const graph = `flowchart LR\n  SA[系统管理员 全平台] -->|创建和管理| P[项目]\n  P --> A[项目授权]\n  P --> B[用户组]\n  A --> C[接口调用]\n  B --> C`;
const source = `# 系统管理\n\n下方关系图使用独立渲染。\n\n${fence}mermaid\n${graph}\n${fence}\n\n## 后续内容\n\n滚动和编辑都应保持源码一致。`;
const routing = `flowchart TD
  Entry["用户输入<br/>文本、图片或附件"] --> Api["应用入口<br/>接收上下文"]
  Api --> Route{"识别与业务分流<br/>意图、模式和实验规则<br/>读取当前请求配置"}
  Route -->|常规路径| Direct["交互服务<br/>问答、搜索和多模态"]
  Route -->|工作流路径| Agent["任务服务<br/>既有任务和新流程"]
  Route -->|独立路径| Skill["保留原有垂类能力"]
  Direct --> Prepare["装配模型输入<br/>历史、图片与工具描述"]
  Agent --> Prepare
  Prepare --> Model["调用模型<br/>模型服务"]
  Model --> Output{"本轮模型输出"}
  Output -->|继续执行| Tools["检索、沙箱、连接器<br/>按需加载工具"]
  Tools -->|结果回填| Prepare
  Output -->|完成回答| Reply["回包转换与交付<br/>正文、引用或文件"]
  Skill --> Reply
  Reply --> Done["终端渲染、保存会话"]
`;
const dense = `flowchart TB
  S[开始] --> A0 & A1 & A2 & A3
  A0 --> B1 & B2
  A1 --> B2 & B3
  A2 --> B3 & B0
  A3 --> B0 & B1
  B0 --> C1 & C3
  B1 --> C0 & C1
  B2 --> C2 & C3
  B3 --> C0 & C2
  C0 --> D0 & D1
  C1 --> D0 & D2
  C2 --> D1 & D3
  C3 --> D2 & D3
  D0 & D1 & D2 & D3 --> E[结束]
  D1 -->|重试| A2
  D3 -->|补充| B1
`;

// Sample rendered routes to count transverse crossings, excluding shared endpoints.
function layoutMetrics(svg) {
  const edges = [...svg.querySelectorAll('path.flowchart-link')];
  const toDiagram = svg.getCTM().inverse();
  const segments = edges.map(path => {
    const length = path.getTotalLength();
    const transform = toDiagram.multiply(path.getCTM());
    const points = Array.from({ length: 49 }, (_, i) =>
      path.getPointAtLength(length * (.018 + .964 * i / 48)).matrixTransform(transform));
    return points.slice(1).map((point, i) => [points[i], point]);
  });
  const side = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  let crossings = 0;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      for (const [a, b] of segments[i]) for (const [c, d] of segments[j]) {
        if (side(a, b, c) * side(a, b, d) < -1e-7 && side(c, d, a) * side(c, d, b) < -1e-7) crossings++;
      }
    }
  }
  return {
    width: Math.round(svg.viewBox.baseVal.width), height: Math.round(svg.viewBox.baseVal.height),
    nodes: svg.querySelectorAll('g.node').length, edges: edges.length, crossings,
    cubicEdges: edges.filter(path => /[CS]/u.test(path.getAttribute('d'))).length,
    labels: [...svg.querySelectorAll('g.node .label, g.edgeLabel .label')].map(label => label.textContent).filter(Boolean).sort(),
  };
}

try {
  server = spawn(resolve('node_modules/.bin/vite'), [...(production ? ['preview'] : []), '--config', 'apps/demo/vite.config.mjs', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
  await waitForHttp(`http://127.0.0.1:${port}/`, 15_000);
  chrome = spawn(process.env.CHROME_BIN ?? findChrome(), ['--headless=new', '--no-first-run', '--disable-background-networking', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, `http://127.0.0.1:${port}/`], { stdio: 'ignore' });
  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 15_000);
  const pages = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) => response.json());
  client = await connectCdp(pages.find((page) => page.type === 'page' && page.url.includes(`:${port}`)).webSocketDebuggerUrl);
  client.socket.addEventListener('message', (event) => { const message = JSON.parse(String(event.data)); if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text); });
  await client.command('Runtime.enable');
  // This case keeps the caret in Mermaid source while changing its theme.
  // Keep the CDP page focused independently of other browser sessions.
  await client.command('Emulation.setFocusEmulationEnabled', { enabled: true });
  await client.command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 850, deviceScaleFactor: 1, mobile: false });
  await waitForEvaluation(client, `location.origin==='http://127.0.0.1:${port}' && document.querySelector('#mode')?.disabled===false`, 30_000);
  await client.evaluate(`(async()=>{
    // Make a classic page scrollbar measurable without disabling it.
    const style=document.createElement('style');style.textContent='html::-webkit-scrollbar{width:16px;height:16px}html::-webkit-scrollbar-thumb{background:#777}';document.head.append(style);
    window.renderCalls=[];
    if (!${production}) {const {loadMermaid}=await import('/src/mermaid-loader.ts');const mermaid=(await loadMermaid()).default,original=mermaid.render.bind(mermaid);mermaid.render=(...args)=>{renderCalls.push({id:args[0],hasContainer:!!args[2]});return original(...args)}}
    window.pageSamples=[];window.stageEvents=[];
    window.samplePage=reason=>{const e=document.scrollingElement,r=document.querySelector('#editor-root').getBoundingClientRect(),s=document.querySelector('.cm-scroller')?.getBoundingClientRect();pageSamples.push({reason,height:e.scrollHeight,clientHeight:e.clientHeight,width:document.documentElement.clientWidth,innerWidth:innerWidth,left:r.left,right:r.right,editorWidth:r.width,scrollTop:e.scrollTop,scrollerWidth:s?.width})};
    window.pageObserver=new MutationObserver(records=>{for(const record of records)for(const node of [...record.addedNodes,...record.removedNodes]){if(node.nodeType!==1)continue;const el=node;if(el.id?.startsWith('djot-mermaid-')||el.hasAttribute('data-jot-mermaid-stage')){const r=el.getBoundingClientRect();stageEvents.push({id:el.id,stage:el.hasAttribute('data-jot-mermaid-stage'),connected:el.isConnected,rect:{x:r.x,y:r.y,width:r.width,height:r.height},bodyHeight:document.scrollingElement.scrollHeight});samplePage('stage-mutation')}}});
    pageObserver.observe(document.body,{childList:true});
    let active=true;window.stopFrames=()=>{active=false};const tick=()=>{if(!active)return;samplePage('frame');requestAnimationFrame(tick)};requestAnimationFrame(tick);samplePage('baseline');
  })()`);
  const baseline = await client.evaluate(`pageSamples[0]`);
  assert(baseline.height <= baseline.clientHeight + 1, 'the demo initially has no page overflow');
  await client.evaluate(`(()=>{
    // Reproduce a font notification while the edit's first root projection is in flight.
    const postMessage=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...options){
      const body=message.body;
      if (body?.type==='project' && body.projection.revision>0 &&
          body.projection.slices.some(slice=>slice.parentId==='0' && slice.window.type==='around-range')) {
        Worker.prototype.postMessage=postMessage;
        window.resumeRootProjection=()=>postMessage.call(this,message,...options);
        return;
      }
      return postMessage.call(this,message,...options);
    };
    const view=document.querySelector('.cm-content').cmTile.root.view;
    view.focus();
    view.dispatch({changes:{from:0,to:view.state.doc.length,insert:${JSON.stringify(source)}},selection:{anchor:0}});
  })()`);
  await waitForEvaluation(client, `typeof window.resumeRootProjection==='function'`, 15_000);
  await client.evaluate(`(()=>{
    document.fonts.dispatchEvent(new Event('loadingdone'));
    window.resumeRootProjection();
  })()`);
  await waitForEvaluation(client, `document.querySelector('#status').dataset.state==='complete' && !!document.querySelector('.jot-plugin-block[data-jot-plugin-state="ready"] svg')`, 60_000);
  const nodeFill = `getComputedStyle(document.querySelector('.jot-mermaid[data-jot-mermaid-theme="base"] .node rect')).fill`;
  // The insert control and diagram nodes share the host's --control-hover token.
  const palette = "getComputedStyle(document.querySelector('#insert')).backgroundColor";
  const light = await client.evaluate(palette);
  assert.equal(await client.evaluate(nodeFill), light, 'the light chart uses the Demo palette');
  await client.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  const initial = await client.evaluate(`({samples:pageSamples,stages:stageEvents,calls:renderCalls,source:document.querySelector('.cm-content').cmTile.root.view.state.doc.toString()})`);
  evidence.push({ case: 'diagram-render', ...initial });
  assert.equal(initial.source, source, 'rendering preserves the exact graph source');
  if (!production) assert(initial.calls.length > 0, 'the real Mermaid renderer was called');
  assert(initial.stages.length > 0, 'the real Mermaid drawing stage was observed');
  assert(initial.samples.every((sample) => sample.height <= sample.clientHeight + 1), 'rendering must not create a page scrollbar');
  assert(initial.stages.every((stage) => stage.stage), 'Mermaid scratch SVG must be contained in its own staging host');
  if (!production) assert(initial.calls.every((call) => call.hasContainer), 'every Mermaid render receives a staging container');
  assert(initial.samples.every((sample) => Math.abs(sample.editorWidth - baseline.editorWidth) < 1), 'page width stays stable while diagrams are rendered');
  assert(initial.samples.every((sample) => Math.abs(sample.left - baseline.left) < 1), 'the centered editor does not shift horizontally');
  const screenshot = await client.command('Page.captureScreenshot', { format: 'png' });
  writeFileSync(resolve(output, 'diagram.png'), Buffer.from(screenshot.data, 'base64'));

  // A chart can finish drawing inside a document shorter than the viewport.
  // Its new height must move the gutter control along with the heading below it.
  const foldPoint = `(()=>{
    const heading=[...document.querySelectorAll('.cm-line.jot-md-heading')].find(line=>line.textContent==='后续内容');
    if (!heading) return false;
    const row=heading.getBoundingClientRect();
    for (const button of document.querySelectorAll('.jot-heading-fold-gutter button[data-jot-fold-id]')) {
      const rect=button.getBoundingClientRect(), x=rect.left+rect.width/2, y=rect.top+rect.height/2;
      if (Math.abs(y-(row.top+row.height/2))<2 && document.elementFromPoint(x,y)===button) return {x,y,id:button.dataset.jotFoldId};
    }
    return false;
  })()`;
  await waitForEvaluation(client, foldPoint, 5_000);
  const fold = await client.evaluate(foldPoint);
  const button = `document.querySelector('.jot-heading-fold-gutter button[data-jot-fold-id="${fold.id}"]')`;
  const clickFold = async () => {
    const { x, y } = await client.evaluate(`(()=>{const r=${button}.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    for (const type of ['mousePressed', 'mouseReleased']) await client.command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
  };
  await clickFold();
  await waitForEvaluation(client, `${button}?.getAttribute('aria-expanded')==='false'`, 5_000);
  await clickFold();
  await waitForEvaluation(client, `${button}?.getAttribute('aria-expanded')==='true'`, 5_000);

  // Keep a genuine page scrollbar visible while a different theme requires a
  // fresh Mermaid render. Its page width and scroll position must stay put.
  const pageScroll = await client.evaluate(`(()=>{window.extraPage=document.createElement('div');extraPage.style.height='240px';extraPage.textContent='page overflow fixture';document.body.append(extraPage);const e=document.scrollingElement,hasOverflow=e.scrollHeight>e.clientHeight;window.scrollTo(0,100);window.pageSamples=[];samplePage('scroll-baseline');return{hasOverflow,top:e.scrollTop,height:e.scrollHeight,left:document.querySelector('#editor-root').getBoundingClientRect().left}})()`);
  assert(pageScroll.hasOverflow && pageScroll.top > 0, 'genuine page overflow remains scrollable');
  await client.evaluate(`document.querySelector('#theme').click()`);
  assert.notEqual(await client.evaluate(palette), light, 'theme switch changes the Demo palette');
  await waitForEvaluation(client, `document.querySelector('.jot-mermaid .node rect') && ${nodeFill}===${palette} && ${production ? "stageEvents.filter(event=>event.stage && event.connected).length>=2" : "renderCalls.length>=2"}`, 60_000);
  const scrollingRender = await client.evaluate(`({samples:pageSamples,calls:renderCalls.length,top:document.scrollingElement.scrollTop})`);
  assert(scrollingRender.samples.every((sample) => sample.height === pageScroll.height && Math.abs(sample.left - pageScroll.left) < 1), 'an existing page scrollbar remains stable during a new diagram render');
  assert(scrollingRender.samples.every((sample) => sample.scrollTop === pageScroll.top), 'diagram rendering does not temporarily move the page');
  assert.equal(scrollingRender.top, pageScroll.top, 'diagram rendering does not move an independently scrolled page');
  await client.evaluate(`(()=>{window.stopFrames();pageObserver.disconnect();extraPage.remove();window.scrollTo(0,0)})()`);
  const darkDiagram = await client.command('Page.captureScreenshot', { format: 'png' });
  writeFileSync(resolve(output, 'diagram-dark.png'), Buffer.from(darkDiagram.data, 'base64'));
  evidence.push({ case: 'legitimate-page-scroll-during-render', ...pageScroll, calls: scrollingRender.calls, frames: scrollingRender.samples.length });

  // Enter the actual graph source and check every native line against CM's
  // authoritative line, not merely a screenshot or a duplicate textContent.
  const point = await client.evaluate(`(()=>{const r=document.querySelector('.jot-mermaid svg').getBoundingClientRect();return{x:(r.left+r.right)/2,y:(r.top+r.bottom)/2}})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await client.command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
  await waitForEvaluation(client, `!!document.querySelector('.jot-live-preview-code-scroll .jot-code-line') && !document.querySelector('.jot-plugin-block')`, 20_000);
  const editing = await client.evaluate(`(()=>{const v=document.querySelector('.cm-content').cmTile.root.view,w=document.querySelector('.jot-live-preview-code-scroll');const lines=[...w.querySelectorAll('.jot-code-line')].map(n=>{const pos=v.posAtDOM(n,0),line=v.state.doc.lineAt(pos);return{actual:n.textContent,expected:line.text}});const e=document.scrollingElement;return{source:v.state.doc.toString(),lines,outerOverflow:e.scrollWidth-e.clientWidth,wrapperCount:document.querySelectorAll('.jot-live-preview-code-scroll').length}})()`);
  assert.equal(editing.source, source);
  assert.equal(editing.wrapperCount, 1);
  assert(editing.lines.some((line) => line.expected.includes('系统管理员')) && editing.lines.every((line) => line.actual === line.expected), 'each displayed code line matches exactly one source line');
  assert(editing.outerOverflow <= 1, 'editable graph source cannot widen the page');
  evidence.push({ case: 'edit-diagram-source', ...editing });

  const longLabel = Array.from({ length: 72 }, (_, index) => `片段${String(index).padStart(2, '0')}管理员`).join(' ');
  const longSource = `# 系统管理\n\n${fence}mermaid\nflowchart LR\n  SA["${longLabel}"] --> P[项目]\n  P --> A[项目授权]\n${fence}\n\n## 后续内容`;
  const insideLabel = longSource.indexOf(longLabel) + 1;
  await client.evaluate(`(()=>{const v=document.querySelector('.cm-content').cmTile.root.view;v.focus();v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(longSource)}},selection:{anchor:${insideLabel}}})})()`);
  await waitForEvaluation(client, `document.querySelector('#status').dataset.state==='complete' && !!document.querySelector('.jot-live-preview-code-scroll .jot-code-line')`, 30_000);
  const longBefore = await client.evaluate(`(()=>{const v=document.querySelector('.cm-content').cmTile.root.view,w=document.querySelector('.jot-live-preview-code-scroll'),line=[...w.querySelectorAll('.jot-code-line')].find(n=>n.textContent.includes('SA[')),r=line.getBoundingClientRect(),p=w.getBoundingClientRect(),e=document.scrollingElement;return{actual:line.textContent,expected:v.state.doc.lineAt(v.posAtDOM(line,0)).text,scrollWidth:w.scrollWidth,clientWidth:w.clientWidth,outerOverflow:e.scrollWidth-e.clientWidth,point:{x:p.left+p.width/2,y:(r.top+r.bottom)/2}}})()`);
  assert.equal(longBefore.actual, longBefore.expected, 'a long graph source line is painted once');
  assert(longBefore.scrollWidth > longBefore.clientWidth + 100 && longBefore.outerOverflow <= 1, 'the long source scrolls within its code block');
  const scrolledSource = `document.querySelector('.cm-content')?.cmTile?.root?.view?.hasFocus === true &&
    document.querySelector('.jot-live-preview-code-scroll')?.scrollLeft > 100`;
  const codeBackgroundPoints = `(()=>{
    if (!(${scrolledSource})) return null;
    const wrapper = document.querySelector('.jot-live-preview-code-scroll');
    const {left,right} = wrapper.getBoundingClientRect();
    return [...wrapper.querySelectorAll('.jot-live-preview-code-boundary')].map(line=>{
      const {top,bottom} = line.getBoundingClientRect();
      return [left+20,right-20].map(x=>[Math.round(x),Math.round((top+bottom)/2)]);
    });
  })()`;
  const sampleCodeBackground = async (filename) => {
    const points = await client.evaluate(codeBackgroundPoints);
    assert(points?.length === 2, 'the focused and scrolled source has both fence boundaries before capture');
    const shot = await client.command('Page.captureScreenshot', { format: 'png' });
    assert.deepEqual(await client.evaluate(codeBackgroundPoints), points, 'the focused source geometry stays stable during capture');
    writeFileSync(resolve(output, filename), Buffer.from(shot.data, 'base64'));
    return client.evaluate(`(async()=>{
      const image = new Image();
      image.src = ${JSON.stringify(`data:image/png;base64,${shot.data}`)};
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d',{willReadFrequently:true});
      context.drawImage(image,0,0);
      return ${JSON.stringify(points)}.map(row=>row.map(([x,y])=>[...context.getImageData(x,y,1,1).data]));
    })()`);
  };
  await client.command('Input.dispatchMouseEvent', { type: 'mouseWheel', ...longBefore.point, deltaX: 600, deltaY: 0 });
  await waitForEvaluation(client, scrolledSource, 10_000);
  const longVisual = await client.evaluate(`(()=>{const w=document.querySelector('.jot-live-preview-code-scroll');return [w,...w.querySelectorAll('div')].map(n=>{const s=getComputedStyle(n),r=n.getBoundingClientRect();return{class:n.className,background:s.backgroundColor,backgroundImage:s.backgroundImage,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,scrollLeft:n.scrollLeft}})})()`);
  const samplePixels = await sampleCodeBackground('source-edit.png');
  evidence.push({ case: 'code-background-pixels', pixels: samplePixels });
  assert(samplePixels.length === 2 && samplePixels.every(([left, right]) => left.every((channel, index) => Math.abs(channel - right[index]) <= 1)), 'horizontal scrolling keeps the code block background uniform');
  await client.evaluate(`document.querySelector('#theme').click()`);
  await waitForEvaluation(client, `document.documentElement.dataset.theme==='light' && (${scrolledSource})`, 20_000);
  await client.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  const lightPixels = await sampleCodeBackground('source-edit-light.png');
  assert(lightPixels.length === 2 && lightPixels.every(([left, right]) => left.every((channel, index) => Math.abs(channel - right[index]) <= 1)), 'the light theme also keeps a uniform code block background');
  evidence.push({ case: 'code-background-light-theme', pixels: lightPixels });
  for (const type of ['mousePressed', 'mouseReleased']) await client.command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...longBefore.point });
  const at = await client.evaluate(`document.querySelector('.cm-content').cmTile.root.view.state.selection.main.head`);
  assert(at > longSource.indexOf(longLabel) && at < longSource.indexOf(longLabel) + longLabel.length, 'a click after horizontal scrolling maps into the actual label');
  await client.command('Input.insertText', { text: '测' });
  await waitForEvaluation(client, `document.querySelector('#status').dataset.state==='complete'`, 20_000);
  const longAfter = await client.evaluate(`(()=>{const v=document.querySelector('.cm-content').cmTile.root.view,w=document.querySelector('.jot-live-preview-code-scroll'),line=[...w.querySelectorAll('.jot-code-line')].find(n=>n.textContent.includes('SA['));return{source:v.state.doc.toString(),actual:line.textContent,expected:v.state.doc.lineAt(v.posAtDOM(line,0)).text,scrollLeft:w.scrollLeft}})()`);
  assert.equal(longAfter.source, longSource.slice(0, at) + '测' + longSource.slice(at), 'editing updates exactly the selected source position');
  assert.equal(longAfter.actual, longAfter.expected, 'editing does not duplicate the visible source');
  assert(longAfter.scrollLeft > 100, 'the code viewport preserves the user-selected horizontal offset');
  evidence.push({ case: 'long-diagram-source-scroll-and-edit', at, beforeWidth: longBefore.scrollWidth, afterScroll: longAfter.scrollLeft, visual: longVisual });
  const chain = Array.from({ length: 14 }, (_, i) => `N${i}["服务 ${i} · 数据处理"]`).join(" --> ");
  const openDiagram = async (graph) => {
    const markdown = `# 流程图\n\n${fence}mermaid\n${graph.trim()}\n${fence}\n\n## 后续内容`;
    const previousId = await client.evaluate("document.querySelector('.jot-mermaid svg')?.id ?? ''");
    await client.evaluate(`(()=>{const v=document.querySelector('.cm-content').cmTile.root.view;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(markdown)}},selection:{anchor:0}})})()`);
    await waitForEvaluation(client, `(()=>{const svg=document.querySelector('.jot-mermaid svg');return !!svg && svg.id!==${JSON.stringify(previousId)}})()`, 30_000);
    return markdown;
  };
  await client.evaluate(`(()=>{const locale=document.querySelector('#editor-locale');locale.value='zh-CN';locale.dispatchEvent(new Event('change'))})()`);
  const chart = ".jot-mermaid";
  const toggle = ".jot-mermaid__toggle";
  const geometry = () => client.evaluate(`(()=>{
    const svg=document.querySelector('${chart} svg'), viewport=svg.parentElement, page=document.scrollingElement;
    const rect=svg.getBoundingClientRect(), label=svg.querySelector('g.node .nodeLabel');
    const labelPx=label ? parseFloat(getComputedStyle(label).fontSize)*svg.getScreenCTM().a : undefined;
    return { id:svg.id, labelPx, natural:svg.viewBox.baseVal.width, naturalHeight:svg.viewBox.baseVal.height,
      rendered:rect.width, renderedHeight:rect.height, viewport:viewport.clientWidth, viewportHeight:viewport.clientHeight,
      overflowX:viewport.scrollWidth-viewport.clientWidth, overflowY:viewport.scrollHeight-viewport.clientHeight,
      pageOverflow:page.scrollWidth-page.clientWidth, scrollLeft:viewport.scrollLeft, scrollTop:viewport.scrollTop };
  })()`);
  const positions = () => client.evaluate(`[...document.querySelectorAll('.jot-mermaid g.node')].map(node=>{const p=node.transform.baseVal.consolidate().matrix;return {x:p.e,y:p.f}})`);
  const fitsWithoutScroll = ({ rendered, viewport, overflowX, pageOverflow }) =>
    rendered <= viewport + 1 && overflowX <= 1 && pageOverflow <= 1;
  const wideSource = await openDiagram(`flowchart LR\n${chain}`);
  const rowLayout = await positions();
  const rowSize = await geometry();
  assert(rowLayout.some((point, i) => i && point.y > rowLayout[i - 1].y && point.x < rowLayout[i - 1].x),
    'a long LR chain starts a new row without changing reading direction');
  assert(fitsWithoutScroll(rowSize) && Math.abs(rowSize.natural - rowSize.rendered) < 1,
    `the LR chain retains its natural scale without an inner or outer scrollbar: ${JSON.stringify(rowSize)}`);
  evidence.push({ case: 'folded-rows', rowSize });
  assert.equal(await client.evaluate("document.querySelector('.cm-content').cmTile.root.view.state.doc.toString()"), wideSource);

  await openDiagram(`---\nconfig:\n  layout: dagre\n---\nflowchart LR\n${chain}`);
  const oversized = await geometry();
  assert(oversized.natural > oversized.viewport && fitsWithoutScroll(oversized),
    `an explicitly wide SVG fits by width: ${JSON.stringify(oversized)}`);
  evidence.push({ case: 'oversized-explicit-layout', oversized });

  await openDiagram(`flowchart TD\n${chain}`);
  const chainLayout = await positions();
  const chainSize = await geometry();
  assert(new Set(chainLayout.map(p => p.x)).size > 1 && chainSize.overflowX <= 1, `chain wraps into columns: ${JSON.stringify(chainLayout)}`);
  assert(Math.abs(chainSize.rendered - chainSize.natural) <= 1 && chainSize.labelPx > 0);
  evidence.push({case:'folded-chain', chainLayout, chainSize});
  const chainShot = await client.command('Page.captureScreenshot', { format: 'png' });
  writeFileSync(resolve(output, 'folded-chain.png'), Buffer.from(chainShot.data, 'base64'));
  // Vary only the content box, as when dragging a sidebar. Track actual stage
  // creations and committed SVGs independently of the host's ResizeObserver.
  await client.evaluate(`(()=>{
    window.diagramChanges = {stages:0, commits:0, loading:0};
    window.layoutTimes = [];
    let started;
    const host = document.querySelector('.jot-plugin-block');
    window.layoutObserver = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if(node.nodeType !== 1) continue;
        if(node.matches('[data-jot-mermaid-stage]')) {diagramChanges.stages++;started=performance.now()}
        if(record.target === host && node.matches('.jot-mermaid')) {diagramChanges.commits++;if(started!==undefined){layoutTimes.push(performance.now()-started);started=undefined}}
        if(record.target === host && node.matches('.jot-plugin-block__status')) diagramChanges.loading++;
      }
    });
    layoutObserver.observe(document.body,{childList:true,subtree:true});
  })()`);
  const drag = widths => client.evaluate(`(async()=>{
    const block=document.querySelector('.jot-plugin-block');
    for (const w of ${JSON.stringify(widths)}) {
      block.style.width = w+'px';
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    }
  })()`);
  await drag([780, 765, 750, 740]);
  assert.deepEqual(await client.evaluate('diagramChanges'), {stages:0, commits:0, loading:0});
  // The same labels can fit two columns in 300px with Linux fallback fonts.
  // Size the pane from the unscaled nodes so it fits one column on either host.
  const nodeWidths = await client.evaluate(`[...document.querySelectorAll('.jot-mermaid g.node')].map(node => node.getBBox().width)`);
  const narrowWidth = Math.round(Math.max(...nodeWidths) * 1.6);
  assert(narrowWidth > 0 && narrowWidth < 2 * Math.min(...nodeWidths), 'two nodes cannot fit side by side');
  await drag([narrowWidth]);
  await waitForEvaluation(client, 'diagramChanges.commits === 1', 15_000);
  const narrow = await positions();
  assert(narrow.every((p, i) => i === 0 || p.y > narrow[i - 1].y), `the narrow pane keeps a single column: ${JSON.stringify({ narrow, size: await geometry() })}`);
  const narrowSize = await geometry();
  assert.equal(narrowSize.viewport, narrowWidth);
  assert(Math.abs(narrowSize.natural - narrowSize.rendered) < 1 && narrowSize.overflowX <= 1);
  assert(Math.abs(narrowSize.labelPx - chainSize.labelPx) < .1, 'changing column count preserves the effective label font size');
  await drag([narrowWidth - 10, narrowWidth - 20, narrowWidth - 30, 740]);
  await waitForEvaluation(client, 'diagramChanges.commits === 2', 15_000);
  assert.deepEqual(await positions(), chainLayout);
  const changes = await client.evaluate('diagramChanges');
  assert.deepEqual(changes, {stages:1, commits:2, loading:0}, 'returning to a cached width skips Mermaid rendering');
  evidence.push({case:'width-changes', changes, narrowSize, stageToCommitMs:await client.evaluate('layoutTimes')});
  await client.evaluate("layoutObserver.disconnect();document.querySelector('.jot-plugin-block').style.removeProperty('width')");
  const setFontSize = size => client.evaluate(`(()=>{
    const field=document.querySelector('#font-size');field.value=${size};field.dispatchEvent(new Event('change'));
  })()`);
  await setFontSize(22);
  await waitForEvaluation(client, `parseFloat(getComputedStyle(document.querySelector('${chart} g.node .nodeLabel')).fontSize) === 22`, 15_000);
  const largerText = await geometry();
  assert(fitsWithoutScroll(largerText) && Math.abs(largerText.labelPx - 22) < .1);
  await setFontSize(17);
  await waitForEvaluation(client, `parseFloat(getComputedStyle(document.querySelector('${chart} g.node .nodeLabel')).fontSize) === 17`, 15_000);
  evidence.push({ case: 'font-setting', largerText });

  for (const [name, graph, nodes, edges] of [['routing', routing, 12, 14], ['dense', dense, 18, 34]]) {
    await openDiagram(`---\nconfig:\n  layout: dagre\n  flowchart:\n    nodeSpacing: 50\n    rankSpacing: 50\n    padding: 15\n    wrappingWidth: 200\n---\n${graph}`);
    const measure = () => client.evaluate(`(${layoutMetrics})(document.querySelector('${chart} svg'))`);
    const before = await measure();
    await openDiagram(graph);
    const after = await measure();
    const overview = await geometry();
    evidence.push({ case: name, before, after, overview });
    assert.deepEqual([before.nodes, before.edges, after.nodes, after.edges], [nodes, edges, nodes, edges]);
    assert.deepEqual(after.labels, before.labels, 'the layout preserves every node and edge label');
    assert(before.cubicEdges > 0 && after.cubicEdges === 0, 'the default flowchart uses ELK routes and an explicit Dagre layout still works');
    assert(after.height < before.height && after.crossings <= before.crossings, `shorter routes without extra crossings: ${JSON.stringify({ before, after })}`);
    if (name === 'dense') assert(after.crossings <= before.crossings * .8, 'dense graph reduces transverse crossings');
    assert(fitsWithoutScroll(overview), 'branching and cyclic diagrams fit without scrollbars');
    const shot = await client.command('Page.captureScreenshot', { format: 'png' });
    writeFileSync(resolve(output, `${name}-original.png`), Buffer.from(shot.data, 'base64'));
  }
  // The entry is declared last, after the loop that previously occupied its rank.
  const agentLoop = `flowchart TD
    Pool{agent 在池中？} -->|否| Normal[保留正常输出]
    Pool -->|是| Gray{配置灰度？}
    Gray -->|是| Hit[HitGrayUser]
    Gray -->|否| Offline[置灰下线]
    Normal --> More{还有下一个？}
    Hit --> More
    Offline --> More
    More -->|是| Each[遍历每个 agent]
    More -->|否| Done[完成]
    Each --> Pool
    Start[请求接口] --> Infos[拿到 agentInfos] --> Each`;
  await openDiagram(agentLoop);
  const nodesByText = await client.evaluate(`Object.fromEntries([...document.querySelectorAll('.jot-mermaid g.node')].map(node=>{
    const box=node.getBoundingClientRect();return [node.textContent.trim(),{left:box.left,right:box.right,top:box.top,bottom:box.bottom}];
  }))`);
  assert(Object.entries(nodesByText).every(([text, box])=>text==='请求接口' || box.top >= nodesByText['请求接口'].top));
  assert(nodesByText['请求接口'].bottom < nodesByText['拿到 agentInfos'].top &&
    nodesByText['拿到 agentInfos'].right < nodesByText['遍历每个 agent'].left, 'the two-step prelude feeds the loop in the next column');
  evidence.push({ case: 'agent-loop', geometry:await geometry(), nodesByText });
  const loopShot = await client.command('Page.captureScreenshot', {format:'png'});
  writeFileSync(resolve(output,'agent-loop.png'), Buffer.from(loopShot.data,'base64'));
  await openDiagram('flowchart TD\n subgraph G[分组]\n A --> B\n end\n B --> B');
  assert.equal(await client.evaluate("document.querySelectorAll('.jot-mermaid g.cluster').length"), 1, 'subgraphs use the stock ELK renderer');
  await openDiagram(`flowchart BT\n${chain}`);
  const upward = await positions();
  assert(upward.every((p,i)=>i===0 || p.x!==upward[i-1].x || p.y < upward[i-1].y), 'BT reads upwards inside each column');

  // Exit Mermaid source with a real edit. Observe the caret below the diagram
  // on each animation frame from Mermaid staging through the final CM measure.
  const editLines = Array.from({length:13}, (_, i) => `N${i} --> N${i+1}`).join('\n');
  const note = ['# 文档', '前置段落\n\n'.repeat(12), fence+'mermaid', 'flowchart TD', editLines, fence, '', '光标所在段落',
    ...Array.from({length:45}, (_, i) => '\n后续段落 '+i)].join('\n');
  await client.evaluate(`(()=>{
    const v=document.querySelector('.cm-content').cmTile.root.view;
    v.focus();v.dispatch({changes:{from:0,to:v.state.doc.length,insert:${JSON.stringify(note)}},selection:{anchor:${note.indexOf('N13')+1}},scrollIntoView:true});
  })()`);
  await waitForEvaluation(client, "!!document.querySelector('.jot-live-preview-code-scroll')", 15_000);
  await client.evaluate(`(async()=>{
    const v=document.querySelector('.cm-content').cmTile.root.view;
    v.dispatch({effects:v.constructor.scrollIntoView(v.state.selection.main.head,{y:'center'})});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  })()`);
  await client.evaluate(`(()=>{
    const v=document.querySelector('.cm-content').cmTile.root.view;
    v.dispatch({changes:{from:${note.indexOf('N0')+2},insert:'[新入口]'}});
    const anchor=v.state.doc.toString().indexOf('光标所在段落')+1;
    window.caretSamples=[];window.recordCaret=false;
    const take=()=>{const r=v.coordsAtPos(anchor);
      if(r) caretSamples.push({y:r.top,scroll:v.scrollDOM.scrollTop,anchor:v.state.selection.main.head,at:performance.now()});
    };
    window.stopCaret=()=>{window.recordCaret=false;take();window.caretObserver.disconnect()};
    const tick=()=>{if(window.recordCaret){take();requestAnimationFrame(tick)}};
    window.caretObserver=new MutationObserver(records=>{
      if(!window.recordCaret && records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1 && n.matches('[data-jot-mermaid-stage]')))){
        window.recordCaret=true;tick();
      }
    });
    caretObserver.observe(document.body,{childList:true});
    v.focus();v.dispatch({selection:{anchor},scrollIntoView:true});
  })()`);
  await waitForEvaluation(client, "window.recordCaret && document.querySelector('.jot-mermaid svg')", 30_000);
  await client.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
  const caret = await client.evaluate("(()=>{stopCaret();return caretSamples})()");
  evidence.push({case:'caret-below-edited-diagram', samples:caret});
  assert(caret.length > 1 && caret.every(sample => sample.anchor === caret[0].anchor));
  assert(caret.every(sample => Math.abs(sample.y - caret[0].y) <= 1), `caret stays in place during the cold commit: ${JSON.stringify(caret)}`);
  const themeId = await client.evaluate("document.querySelector('.jot-mermaid svg').id");
  await client.evaluate("document.querySelector('#theme').click()");
  await waitForEvaluation(client, `document.querySelector('.jot-mermaid svg')?.id !== ${JSON.stringify(themeId)} && !!document.querySelector('.jot-mermaid svg')`, 30_000);
  const afterTheme = await client.evaluate("(()=>{const v=document.querySelector('.cm-content').cmTile.root.view;return {y:v.coordsAtPos(v.state.selection.main.head).top,scroll:v.scrollDOM.scrollTop}})()");
  evidence.push({case:'caret-below-themed-diagram', afterTheme});
  assert(Math.abs(afterTheme.y - caret.at(-1).y) <= 1 && Math.abs(afterTheme.scroll - caret.at(-1).scroll) <= 1, 'a theme repaint preserves the caret screen position and editor scroll');
  await openDiagram('sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Reply');
  assert.equal(await client.evaluate("document.querySelectorAll('.jot-mermaid .messageText').length"), 2);
  assert.equal(await client.evaluate(`document.querySelector('${toggle}').hidden`), true, 'a small sequence diagram does not need a size toggle');
  assert.deepEqual(errors, []);
  writeFileSync(resolve(output, 'report.json'), JSON.stringify({ passed: true, baseline, evidence, errors }, null, 2));
  console.log(`Mermaid viewport browser checks passed: ${output}`);
} catch (error) {
  let state;
  try { state = await client?.evaluate(`({samples:window.pageSamples,stages:window.stageEvents,calls:window.renderCalls, selection:document.querySelector('.cm-content')?.cmTile?.root?.view?.state.selection.main.head, html:document.querySelector('.cm-content')?.innerText.slice(0,900), caret:window.caretSamples})`); } catch {}
  writeFileSync(resolve(output, 'report.json'), JSON.stringify({ passed: false, error: String(error.stack ?? error), evidence, state, errors }, null, 2));
  throw error;
} finally {
  client?.socket.close();
  await stopProcess(chrome);
  await stopProcess(server);
  rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
