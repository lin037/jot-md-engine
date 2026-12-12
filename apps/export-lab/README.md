# 文档导出实验

从同一个 Markdown 快照读取 Engine 的语义投影，生成 PDF、分页 PNG、首张预览和连续长图。实验使用 Typst CLI 排版，可另外生成 Chromium 打印版本用于对照。命令在本机运行。

## 在 Demo 中试用

在示例菜单加载「技术说明（含图表公式）」或「旅行手记」，调整表格列宽，点击「导出」。右侧排版草稿用 CSS 分栏估算页数，可以翻页、拖动表头、用分段色带调整相邻两列和按表还原。每张可调表格对应一条色带，列表限高 156 px，每页最多挂载 8 条。点击表名定位到草稿所在页，翻页保留临时列宽，还原只重算当前表。列表分页仅限制控件数量，全文草稿仍需排版全部表格。N 列有 N−1 个分隔点。多栏时，顶层表格与紧邻其前的标题通栏排版。带通栏表格的草稿按高度翻页，精确分页见 PDF 预览。

- 超过 128 Ki 个 UTF-16 码元时，自动草稿取前 32 Ki 码元内靠后的段落边界，找不到合适边界时保护代理对，显示节选提示。点击加载全文、预览 PDF 或浏览器打印才会处理整份文档。排版全文时仍需容纳完整投影与 HTML 草稿，PDF 阅读器只绘制所选页。节选末尾的未闭合结构可能在全文模式中重排。

- 「预览 PDF」在独立 Worker 中用 Typst Wasm 和本目录的 `layout.typ` 生成 PDF。表格按当前草稿的列宽比例排版。PDF.js 每次绘制一页，「下载 PDF」直接保存预览使用的 Blob。关闭时终止未完成的生成、销毁阅读器并释放下载地址。
- 排版引擎约 21.5 MB，按选择加载 Noto Sans SC 或 Noto Serif SC 常规字重，约 10.6 MB 或 14.8 MB。以上为未压缩体积，仅在预览 PDF 时请求。JetBrains Mono、Lora 和用户导入的字体可用于正文排版。按内容补充 Emoji、阿拉伯文和希伯来文字体。KaTeX 公式按批次绘制，相同地址的图片复用已编码资源。静态站点的 `pdf-notices.txt` 包含相关许可。正文和表格保留文字，公式、图表和插图转为 PNG。缺字、浏览器限制跨域图片读取或组件加载失败时，可用「浏览器打印」按浏览器字体和分页输出 HTML 草稿。

- 正文更改后取消旧任务，独立 Worker 分批读取最新文档的 Rust/Wasm 投影，长表格分时挂载。仅调整版式会复用已挂载的内容。
- 两个 Worker 的节点 ID 互不通用。Demo 用表格起始位置查找当前文档里的顶层表格，读取 `editor.tableLayout(id)`。匹配到的列宽按比例写入固定布局的 `colgroup`。未挂载过、没有布局快照或列数不符的表格使用全表统计和组件的静态列宽算法。不会通过遍历编辑器的可见行来推测整张表格。
- 预览里手动调整的列宽只属于该次预览。更改正文或关闭面板会清除临时调整，Markdown 和编辑器列宽保持不变。下面的 Typst 命令行工具单独排版，不读取浏览器会话。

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

- `paper` 可用 A3、A4、A5、B4、B5、Letter、Legal 或 `[宽, 高]`，自定义纸张、页边距和栏距均用毫米。字号用 pt，行距设置为附加的 em。可通过 `font` 指定本机字体列表。
- 分页、分栏和跨栏可指定 Markdown 顶层块起始行，行号从 1 开始。图片与 Mermaid 默认在文档原位按栏宽缩放。需要全宽时，指定该块的起始行。排版会在原位置结束前一段多栏，随后继续多栏。
- 正文以可选文字写入 PDF，表格按行续排并重复表头。Mermaid 流程图使用原有 ELK 渲染器，导出可移植的 SVG。KaTeX 公式目前以高分辨率图片嵌入。
- 长图按连续单栏重排，宽度用像素设置。栅格化前会检查高度和像素预算。超限时保留已经请求的分页输出，并给出原因。

## 页边界与执行位置

显式分页优先于同一节点的分栏指令。自动分页先尽量保留标题和后续内容，正文允许续排。表格重复短表头，单行确实高于一页时允许该行续排。插图根据可用宽高等比缩放。紧随插图且以「图 1：」「图注：」或 `Figure 1:` 标记的段落会与插图合排，明确指定在图注前分页、分栏或通栏时遵循该指令。长代码让排版器在行间继续。Typst 和浏览器决定具体断点，预览宽度不能用来推算最终页数。

Rust/Wasm 负责解析和语义范围。TypeScript 负责快照传递、素材协调和浏览器预览。PDF 路线使用现有分页器。Typst CLI 是独立进程，Demo 的 HTML 草稿布局和图像采集在主线程，PDF 排版在 Worker 中，单次任务应评估 CPU 和内存争用。

## 验证

```sh
pnpm exec tsc -p apps/export-lab/tsconfig.json
node apps/export-lab/smoke.mjs
node apps/export-lab/smoke.mjs --figures --boundary --large
```

冒烟测试还需要 Poppler 的 `pdfinfo` 和 `pdftotext`。测试会核对纸张尺寸、手动分页与分栏、可复制正文和链接、63 行跨页表格、预览与首张分页图的一致性，以及长图超限时的处理。随输出生成的 `report.json` 分段记录浏览器启动、Engine 投影、素材、首张预览和导出的耗时。两个后端的字体与断行算法不同，耗时和页数应一起解读。

使用 Python Playwright 验证已构建的 Demo。两种浏览器均检查输入、取消、翻页、跳页、列宽传递和还原，核对下载与预览的 SHA-256，再通过 Poppler 读取 PDF 表头坐标。Chromium 还检查浏览器打印的结果。

```sh
pnpm run demo:build
python3 apps/export-lab/demo-smoke.py --large-table
python3 apps/export-lab/demo-smoke.py --browser webkit --large-table
# 额外验证 1 MiB 混合文档和 3 MiB 纯文本的节选与全文末尾
python3 apps/export-lab/demo-smoke.py --large-document
```

正式样稿使用 `../demo/public/samples/engine-technical-note.md` 和 `fixtures/engine-technical-note.json`。它基于项目实测数据说明大文档打开和编辑一致性。PDF 分页使用 Typst 或浏览器排版器，桌面后台调度和超长图自动切片属于后续产品接入。

## Demo 导出计时

在 Demo 完成 PDF 预览、关闭校样后打开性能面板。浏览器 User Timing 仅保留最近成功的 `jot.export.draft` 和 `jot.export.pdf` 各一条。草稿记录投影与挂载，可能是大文档的节选。PDF 从点击计到第一页画布绘制完成，等待全文草稿的时间已经算入，不能再加上草稿总耗时。字体准备包含排版引擎初始化，排版包含数据编码，启动包含按需加载模块、Worker 启动和消息传递。取消、失败和翻页不覆盖成功记录。

### 同一文档重复预览

导出面板为当前完整快照最多保留一份 8 MiB 以内的 PDF Blob。再次预览前比对排版参数、字体、颜色和每张表的实际列宽。改正文或关闭面板会释放引用。更改纸张或列宽后重新生成，超过上限的文件照常预览和下载。每次关闭校样仍销毁 PDF.js 任务、清空画布并撤销下载 URL。复用时字体、图形与排版耗时为零，读取文件和绘制第一页仍需时间。

2026-12-12，Apple M3、Playwright WebKit，用默认设置打开 Demo 的 1 MiB 混合样本，依次预览、关闭校样后立即再次预览，再换 A3。对照和修改后各跑一次。首次为 16.827 → 15.640 秒，重复为 17.089 → 3.916 秒，A3 为 15.247 → 14.083 秒。单次数据仅用于定位重复工作，不能据此推断首次预览提速。复用前后下载的 5,592,254 字节 PDF 哈希相同，换纸后文件变化。桌面导出的生命周期独立。

运行 `python3 apps/export-lab/demo-smoke.py --browser webkit --large-document --large-table` 可核对下载哈希、正文更新、纸张变更、重置列宽后的 PDF 表头坐标及 1 MiB、3 MiB 文档末页。该套件沿用前面用例的排版设置，输出的文件大小和耗时可能与默认设置不同。
