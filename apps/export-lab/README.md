# 文档导出实验

从同一个 Markdown 快照读取 Engine 的语义投影，生成 PDF、分页 PNG、首张预览和连续长图。实验使用 Typst CLI 排版，可另外生成 Chromium 打印版本用于对照。命令在本机运行。

## 在 Demo 中试用

在 Demo 的示例菜单中打开「技术说明（导出示例）」，再点「导出」。当前页的侧栏接收点击时的正文快照，并在独立的 Rust/Wasm Worker 中获取文档结构。更改纸张、边距、字体、字号、栏数或分割位置后，点「应用设置」。预览展示内容和栏宽，实际页边界请在「打印 / 保存 PDF」中查看。这个按钮调用浏览器的打印功能。命令行可直接产生 PDF、分页 PNG 和长图文件。

编辑器只传一份快照。整个文档的投影按批次获取，预览 DOM 和长表格按小时间片挂载，改版时复用同一次投影。Demo 走浏览器的打印输出，下面的 Typst 路径可以生成分页 PNG 与连续长图。

## 运行样例

需要项目已有的 Node、pnpm、生成 Wasm 所需的工具，以及 Chrome 或 Chromium 和 Typst CLI。已验证 Typst 0.15.1。可通过环境变量 `CHROME_BIN`、`JOT_TYPST_BIN` 指定可执行文件。

```sh
pnpm run build:protocol
pnpm run wasm:demo
node apps/export-lab/export.mjs apps/export-lab/fixtures/technical-report.md \
  --config apps/export-lab/fixtures/report-settings.json \
  --out dist/export-lab/report \
  --compare-html
```

`--out` 接受一个尚未创建的目录。默认生成 PDF、分页 PNG 和长图，也可用 `--formats pdf,pages,long` 选择子集。任意 Markdown 文件都可作为输入。图片可使用文档目录中的相对路径，或内嵌 PNG、JPEG、SVG、WebP 数据。无法读取的图片会显示替代文本，并列在 `report.json` 中。

## 设置

```json
{
  "paper": "A4",
  "orientation": "portrait",
  "margins": { "top": 16, "right": 18, "bottom": 17, "left": 18 },
  "columns": 2,
  "gutter": 8,
  "fontSize": 10.5,
  "lineSpacing": 0.55,
  "headingScale": 1,
  "imageScale": 1,
  "longWidth": 1200,
  "ppi": 144,
  "pageBreakBefore": [],
  "columnBreakBefore": [],
  "spanBefore": []
}
```

- `paper` 可用 A4、A5、Letter 或 `[宽, 高]`，自定义纸张、页边距和栏距均用毫米。字号用 pt，行距设置为附加的 em。可通过 `font` 指定本机字体列表。
- 分页、分栏和跨栏可指定 Markdown 顶层块起始行，行号从 1 开始。图片与 Mermaid 默认在文档原位按栏宽缩放。需要全宽时，指定该块的起始行。排版会在原位置结束前一段多栏，随后继续多栏。
- 正文以可选文字写入 PDF，表格按行续排并重复表头。Mermaid 流程图使用原有 ELK 渲染器，导出可移植的 SVG。KaTeX 公式目前以高分辨率图片嵌入。
- 长图按连续单栏重排，宽度用像素设置。栅格化前会检查高度和像素预算。超限时保留已经请求的分页输出，并给出原因。

## 页边界与执行位置

显式分页优先于同一节点的分栏指令。自动分页先尽量保留标题和后续内容，正文允许续排。表格重复短表头，单行确实高于一页时允许该行续排。插图根据可用宽高等比缩放。紧随插图且以「图 1：」「图注：」或 `Figure 1:` 标记的段落会与插图合排，明确指定在图注前分页、分栏或通栏时遵循该指令。长代码让排版器在行间继续。Typst 和浏览器决定具体断点，预览宽度不能用来推算最终页数。

Rust/Wasm 负责解析和语义范围。TypeScript 负责快照传递、素材协调和浏览器预览。PDF 路线使用现有分页器。Typst CLI 是独立进程，浏览器版的样式计算和排版仍在导出窗口，单次任务应评估 CPU 和内存争用。

## 验证

```sh
pnpm exec tsc -p apps/export-lab/tsconfig.json
node apps/export-lab/smoke.mjs
node apps/export-lab/smoke.mjs --figures --boundary --large
```

冒烟测试还需要 Poppler 的 `pdfinfo` 和 `pdftotext`。测试会核对纸张尺寸、手动分页与分栏、可复制正文和链接、63 行跨页表格、预览与首张分页图的一致性，以及长图超限时的处理。随输出生成的 `report.json` 分段记录浏览器启动、Engine 投影、素材、首张预览和导出的耗时。两个后端的字体与断行算法不同，耗时和页数应一起解读。

验证已构建 Demo 的同页侧栏、输入、快照、设置和打印需要 Python Playwright。Chromium 与 WebKit 可分别指定。

```sh
pnpm run demo:build
python3 apps/export-lab/demo-smoke.py --large-table
python3 apps/export-lab/demo-smoke.py --browser webkit
```

正式样稿使用 `../demo/public/samples/engine-technical-note.md` 和 `fixtures/engine-technical-note.json`。它基于项目实测数据说明大文档打开和编辑一致性。PDF 分页使用 Typst 或浏览器排版器，桌面后台调度和超长图自动切片属于后续产品接入。
