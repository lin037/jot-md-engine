# @jot-md/editor 组件接入指南

[English](../../../packages/editor/README.md) · **简体中文**

面向浏览器环境的框架无关 Markdown 编辑器组件。主线程由 CodeMirror 6 处理输入、输入法组词、选区与撤销重做；独立的 Web Worker 运行 Rust/WebAssembly 引擎，负责增量语法解析并只渲染当前视口内容。

## 目录

- [安装](#安装)
- [快速开始（Vite + TypeScript）](#快速开始vite--typescript)
- [在 React / 单页应用中使用](#在-react--单页应用中使用)
- [编辑模式、只读控制与外部更新](#编辑模式只读控制与外部更新)
- [可选插件与富文本能力](#可选插件与富文本能力)
- [命令、快捷键与焦点切换](#命令快捷键与焦点切换)
- [图片与链接处理](#图片与链接处理)
- [多语言（i18n）](#多语言i18n)
- [多标签页撤销历史](#多标签页撤销历史)
- [样式与排版定制](#样式与排版定制)
- [表格列宽](#表格列宽)
- [静态文档渲染](#静态文档渲染)
- [事件与子路径导出](#事件与子路径导出)
- [常见问题排查](#常见问题排查)

## 安装

```sh
npm install @jot-md/editor
```

> **运行环境要求**：需要支持 ES Module Web Worker 和 WebAssembly 的现代浏览器，以及支持解析 Worker URL 与 `.wasm` 资源的打包器（Vite 需配置 `worker: { format: "es" }`）。

## 快速开始（Vite + TypeScript）

### 1. 准备带明确高度的挂载容器

编辑器内部使用虚拟滚动视口，宿主容器必须具备可计算的高度（在 Flex 或 Grid 布局中还需加上 `min-height: 0`）：

```html
<div id="editor" style="height: 80vh; min-height: 0;"></div>
<script type="module" src="/src/main.ts"></script>
```

### 2. 创建 Web Worker 入口

创建 `src/editor.worker.ts` 加载内置的 Rust/Wasm 引擎。使用 Vite 时请在 `vite.config.*` 中配置 `worker: { format: "es" }`：

```ts
import { bootstrapEditorWorker } from "@jot-md/editor/worker";

void bootstrapEditorWorker({
  endpoint: self,
  loadWasm: () => import("@jot-md/editor/wasm"),
});
```

### 3. 挂载 `MarkdownEditor`

```ts
import { MarkdownEditor, type MarkdownEditorOptions } from "@jot-md/editor";

type DocumentId = MarkdownEditorOptions["session"]["documentId"];

const worker = new Worker(new URL("./editor.worker.ts", import.meta.url), {
  type: "module",
});

const editor = new MarkdownEditor({
  root: document.querySelector<HTMLElement>("#editor")!,
  mode: "live-preview",
  session: {
    endpoint: worker,
    documentId: "note" as DocumentId,
    generation: 1,
    source: "# 我的笔记\n\n从这里开始。\n",
    syntaxProfile: {
      id: "default",
      version: 1,
      enabledExtensions: [
        { id: "commonmark-fence-language", version: "1.0.0" },
        { id: "html-inline", version: "1.0.0" },
      ],
    },
  },
  onError: console.error,
});

await editor.open();

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    editor.dispose();
    worker.terminate();
  }
});
```

**关键配置说明：**

- `endpoint`：每个 `MarkdownEditor` 实例独占一个 `Worker`。销毁组件时请先调用 `editor.dispose()`，再调用 `worker.terminate()`。
- `documentId` 与 `generation`：`documentId` 标识逻辑文档；`generation` 用于区分不同的打开生命周期（单次生命周期填 `1` 即可）。
- `syntaxProfile.enabledExtensions`：可选的内置方言扩展：
  - `commonmark-fence-language`（`1.0.0`）：允许标准 CommonMark 写法（如 ```` ```ts ````）；未开启时，反引号后需留空格（```` ``` ts ````）。
  - `html-inline`（`1.0.0`）：在预览视图中识别 `<br>` 换行与单行 `<img>` 标签。
- 请等待 `await editor.open()` 完成后再调用编辑命令或 `setValue()`。

### 安全保存正文

`editor.value` 是编辑区当前的乐观文本，而 `editor.confirmedValue` 是 Rust/Wasm Worker 最近一次确认的文本。执行保存前（且输入法已结束组词时），应等待本轮输入提交完成：

```ts
await editor.input.settled();
const revision = editor.revision;
const markdown = editor.confirmedValue;
await saveDocument(revision, markdown);
```

- 只需确保最新输入与 IME 内容已同步到 Worker 时，使用 `await editor.input.settled()`。
- 若还需等待模式切换或视图渲染全部完成，使用 `await editor.settled()`。

## 在 React / 单页应用中使用

由于 `MarkdownEditor` 直接挂载到真实 DOM 并管理独立 Worker，建议在生命周期钩子中成对创建与释放（并注意防范卸载时 `open()` 尚未结束的竞态）：

```tsx
import { useEffect, useRef } from "react";
import { MarkdownEditor, type MarkdownEditorOptions } from "@jot-md/editor";

type DocumentId = MarkdownEditorOptions["session"]["documentId"];

export function NoteEditor({ id, initialSource }: { id: string; initialSource: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;

    let disposed = false;
    const worker = new Worker(new URL("./editor.worker.ts", import.meta.url), {
      type: "module",
    });

    const editor = new MarkdownEditor({
      root,
      mode: "live-preview",
      session: {
        endpoint: worker,
        documentId: id as DocumentId,
        generation: 1,
        source: initialSource,
        syntaxProfile: {
          id: "default",
          version: 1,
          enabledExtensions: [{ id: "commonmark-fence-language", version: "1.0.0" }],
        },
      },
      onError: console.error,
    });

    void editor.open().catch((error) => {
      if (!disposed) console.error(error);
    });

    return () => {
      disposed = true;
      editor.dispose();
      worker.terminate();
    };
  }, [id]);

  return <div ref={hostRef} style={{ height: "100%", minHeight: 0 }} />;
}
```

## 编辑模式、只读控制与外部更新

| `mode` | 说明 |
| --- | --- |
| `live-preview` | 即时预览：在单栏内完成渲染与原位编辑。光标所在普通块显示源码，表格直接在单元格内编辑。 |
| `split` | 默认模式：左侧为 CodeMirror 源码区，右侧为渲染视图（可通过 `surfaceMode` 指定为 `preview` 或 `pretext`）。 |
| `source` | 在 CodeMirror 中编辑 Markdown 源码，代码块和公式块支持语法高亮。 |
| `preview` | 只读的虚拟化 Markdown 预览视图。 |
| `pretext` | 布局诊断视图：以占位块展示离屏估算高度，用于排查长文档排版尺寸。 |

- **编辑纯文本**时可设置 `{ mode: "source", plainTextSource: true }`。源码视图会关闭 Markdown 高亮、列表续写、代码围栏补全和粘贴图片时的自动转换。搜索和撤销仍可用，主动执行格式命令仍会插入 Markdown 标记。切换到即时预览后恢复 Markdown 编辑。
- **切换视图**：`await editor.setMode("live-preview")`，或在双栏模式下通过 `await editor.setSurfaceMode("pretext")` 切换右侧视图。
- **只读控制**：
  - `editor.setReadOnly(true)`（或初始化时 `input: { readOnly: true }`）会保留 CodeMirror 选区与搜索能力但禁止修改，可通过 `editor.canEdit` 查询当前是否允许编辑。
  - `mode: "preview"` 则仅挂载只读虚拟预览区，不显示源码输入宿主。
- **外部整体替换正文**：在 `open()` 完成后调用 `editor.setValue(markdown)`。

## 可选插件与富文本能力

### 数学公式（KaTeX）

推荐使用按需加载版本（首次遇到公式时才加载 KaTeX），也可使用同步版本，将其传给 `surface.renderMath`（未单独设置 `livePreview.renderMath` 时，即时预览会自动复用）：

```ts
import { MarkdownEditor } from "@jot-md/editor";
import { createLazyKaTeXRenderer } from "@jot-md/editor/math/lazy";
// 同步加载版本：import { createKaTeXRenderer } from "@jot-md/editor/math";

const editor = new MarkdownEditor({
  root,
  session,
  surface: {
    renderMath: createLazyKaTeXRenderer(),
  },
});
```

使用 KaTeX 时，请再引入 `@jot-md/editor/math.css`（已包含 KaTeX 样式与字体资源）。如果设了 `installStyles: false`，直接引入同时包含编辑器与公式样式的 `@jot-md/editor/styles.css`。

### Mermaid 图表

安装可选依赖即可启用自适应流程图布局。首次渲染图表时才会加载 Mermaid。

```sh
pnpm add mermaid@^11.17.2 @mermaid-js/layout-elk@0.2.3 elkjs@^0.9.3
```

```ts
import { createMermaidPlugin } from "@jot-md/editor/mermaid";
import { adaptiveFlowcharts } from "@jot-md/editor/mermaid/elk";

const mermaidPlugin = createMermaidPlugin({
  ...adaptiveFlowcharts,
  theme: "neutral",       // 或传回调 (element) => isDark ? "dark" : "default"
});
```

图表适应正文宽度。线性流程可以换行或折列，带分支的纵向流程可以在只有一条连线的层间折列。布局放得下时，图表保留原始字号。源码指定的布局优先。也可传入自己的 `load: () => import("mermaid")` 使用 Mermaid 默认布局。

还支持 `themeVariables`（建议搭配 `theme: "base"` 使用）、`maxSourceLength`（默认 `50_000`）、`cacheMaxEntries` 与 `cacheMaxBytes`。

### 标题折叠

在 `plugins` 中加入 `createHeadingFoldPlugin()` 即可启用章节折叠（默认快捷键：macOS 为 `Ctrl+Shift+O`，其他平台为 `Ctrl+Alt+F`）。折叠仅影响视觉展示，不会改动原始 Markdown 文本。

### 编辑工具栏

在 `plugins` 中加入 `createToolbarPlugin()` 即可启用内置工具栏，涵盖撤销重做、格式、表格尺寸选择器、图片插入、搜索与命令面板：

```ts
import { createToolbarPlugin } from "@jot-md/editor/toolbar";

const editor = new MarkdownEditor({
  root,
  session,
  plugins: [
    createToolbarPlugin({
      className: "my-toolbar",
      groups: [
        ["history.undo", "history.redo"],
        ["toolbar.open-heading", "format.bold", "toolbar.open-table"],
        ["search.open"],
      ],
    }),
  ],
});
```

可通过 `await editor.setPluginEnabled("toolbar", false)` 动态开关工具栏，也可以通过 `renderIcon(commandId, document)` 替换图标，或直接使用 `editor.canEdit` 和 `editor.executeCommand(id, undefined, { preserveViewport: true })` 打造外部自建工具栏。

### 文档大纲

将虚拟化标题大纲挂载到侧边栏或抽屉容器中：

```ts
import { mountOutline } from "@jot-md/editor/outline";

const outline = mountOutline(document.querySelector<HTMLElement>("#outline")!, editor, {
  rowHeight: 32,
  scrollbar: "direct", // 或 "native"
});

// 销毁面板时清理：
outline.dispose();
```

也可以通过 `createOutlinePlugin({ container, enabled: false })` 将大纲交由编辑器插件系统管理，并使用 `editor.setPluginEnabled("outline", true)` 控制显隐。

## 命令、快捷键与焦点切换

所有格式、块结构、表格、搜索和视图操作都统一注册在 `editor.commands` 中：

- **命令面板与改键界面**：调用 `editor.openCommandPalette()` 打开命令面板，或从 `@jot-md/editor/component` 导入 `mountShortcutSettings(container, editor.commands, editor.i18n)` 挂载快捷键设置面板。
- **代码调用命令**：用 `editor.canExecuteCommand(id, anchor?)` 检查当前选区是否可用，用 `editor.executeCommand(id, anchor?, options?)` 执行。
- **自定义快捷键**：通过 `editor.commands.configureShortcuts({ "format.bold": "Mod-Shift-b", "format.italic": null })` 修改或禁用绑定（`Mod` 在 macOS 对应 `Command`，其他平台对应 `Ctrl`）。
- **组件间焦点导航**：可为 `"focus.editor"`、`"focus.outline"`、`"focus.toolbar"` 绑定快捷键，或通过 `editor.registerFocusTarget("focus.properties", panelElement)` 注册应用自己的侧边面板。

<details>
<summary>内置命令 ID 一览</summary>

| 类别 | 命令 ID |
| --- | --- |
| 行内格式 | `format.bold`、`format.italic`、`format.code`、`format.strikethrough`、`format.math`、`format.link` |
| 段落、标题与列表 | `format.paragraph`、`format.heading-1`..`format.heading-6`、`format.bullet-list`、`format.ordered-list`、`format.task-list`、`format.quote`、`task.toggle-checked`、`list.renumber` |
| 插入内容 | `insert.image`、`insert.code-block`、`insert.math-block`、`insert.table`、`insert.thematic-break` |
| 表格操作 | `table.next-cell`、`table.previous-cell`、`table.cell-above`、`table.cell-below`、`table.clear-cell`、`table.insert-row-below`、`table.delete-row`、`table.insert-column-after`、`table.delete-column` |
| 搜索与替换 | `search.open`、`search.replace`、`search.next`、`search.previous`、`search.replace-next`、`search.replace-all` |
| 编辑与导航 | `history.undo`、`history.redo`、`document.goto-line`、`selection.next-occurrence`、`editor.exit-block`、`editor.insert-before` |
| 焦点与视图 | `focus.editor`、`focus.outline`、`focus.toolbar`、`mode.source`、`mode.live-preview`、`mode.preview` |
| 面板与选择器 | `command.palette`、`shortcut.settings`、`toolbar.open-heading`、`toolbar.open-table`、`toolbar.open-image`、`toolbar.open-more` |

</details>

## 图片与链接处理

### 图片粘贴与插入

配置 `saveImage` 钩子以接管粘贴或本地选取的图片（如上传至对象存储或写入本地目录），并通过 `resolveImageSrc` 将 Markdown 中的持久化路径转换为浏览器可加载的 URL：

```ts
const editor = new MarkdownEditor({
  root,
  session,
  async saveImage(file, { signal }) {
    const { destination } = await uploadImage(file, { signal });
    return { destination, alt: file.name };
  },
  resolveImageSrc(destination) {
    const url = new URL(destination, noteAssetsBaseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  },
});

await editor.open();
editor.insertImage({ destination: "./images/diagram.png", alt: "架构图" });
```

多图同时粘贴或选取时会按原顺序以空格分隔插入同一行，从而安全兼容列表、引用与表格单元格，并支持一次撤销。若任意图片上传失败或被中止，整批操作不会写入正文。

### 拦截链接点击

通过 `surface.onLink`（未单独设置 `livePreview.onLink` 时，即时预览与只读预览共用）拦截文档中的链接点击，适用于桌面端外链打开或 SPA 内部跳转：

```ts
surface: {
  onLink(url, event) {
    event.preventDefault();
    window.open(url, "_blank", "noopener,noreferrer");
  },
}
```

## 多语言（i18n）

`locale` 默认为 `"auto"`，自动匹配浏览器语言偏好（内置 `en` 与 `zh-CN`，无匹配时回退至 `en`）。运行中可通过 `editor.setLocale("zh-CN")` 切换语言，或通过 `translations` 扩展语言与覆盖默认文案：

```ts
const editor = new MarkdownEditor({
  root,
  session,
  locale: "fr",
  translations: {
    fr: {
      Bold: "Gras",
      "Insert image": "Insérer une image",
    },
  },
});
```

词典键名使用英文原文（详见 [phrases.ts](../../../packages/editor/src/core/phrases.ts)），支持 `$1`、`$2` 等占位符。

## 多标签页撤销历史

如果应用希望在切换标签时释放后台标签的编辑器实例与 Worker，同时保留撤销/重做记录：

1. 等待 `await editor.input.settled()` 并保存 `editor.confirmedValue`。
2. 调用 `const history = editor.captureHistory()`（无可撤销记录时返回 `undefined`）并在内存中保存，随后调用 `editor.dispose()` 与 `worker.terminate()`。
3. 重新打开该标签时，将保存的快照传入 `MarkdownEditorOptions.history`。当 `documentId` 与初始 `source` 均匹配时，历史记录会自动恢复。

## 样式与排版定制

组件默认自动注入所需样式。若需由应用统一构建管理 CSS，可导入 `@jot-md/editor/styles.css`（或仅导入不含 KaTeX 的 `@jot-md/editor/core.css`），并在构造选项中设置 `installStyles: false`。

通过 `theme` 选项或运行时方法更新配色与排版参数：

```ts
await editor.setTheme({
  colors: {
    background: "#ffffff",
    text: "#24292f",
    link: "var(--brand-link)",
  },
  layout: {
    fontFamily: "system-ui, sans-serif",
    fontSize: 16,
    codeBlockWrap: "wrap",
    metrics: { paragraphLineHeight: 26 },
  },
});
```

组件内置语法高亮，代码块根据围栏语言标记选择解析器。在编辑器挂载节点上设置 `--jot-syntax-keyword` 等 CSS 变量即可覆盖共用配色。完整变量和明暗主题示例见[语法高亮配色](theming.md#语法高亮配色)。

字号、行高、内边距和代码换行方式请务必通过 `theme.layout` 或 `editor.setLayoutStyle()` 设置，确保离屏估算高度与实际 DOM 高度一致。外部字体加载完成后可调用 `await editor.invalidateLayout()` 重新测量。完整 CSS 变量与类名见 [主题与布局定制](theming.md)。

## 表格列宽

将 `surface.table.mode` 设为 `"adaptive"`，表格会按内容分配宽度。拖动表头分隔线会调整相邻两列。宿主可以用 `resolveTableKey` 和 `widthStorage` 保存并恢复手动列宽，具体用法见[表格配置示例](editor.md#表格交互与列宽)。`@jot-md/editor/table` 导出 `TableLayoutOptions`、`TableWidthPreference` 和 `TableWidthStorage` 类型。

## 静态文档渲染

从 `@jot-md/editor/render` 导入 `StaticDocumentRenderer`，无需挂载编辑器即可渲染文档。传入完整展开的投影（不能有延迟加载的子节点），以及**同一已确认修订**的规范化源码。按文档顺序将 `mount(node)` 返回的元素加入 `root`；将 `root` 接入页面、设置目标宽度并应用宿主样式后，再调用 `prepare(signal)`。

要在静态预览中沿用编辑时的列宽，请给渲染器传入 `table: { resolveTableKey, widthStorage: { load } }`，对当前文档快照使用相同的表格标识。渲染器挂载时只读取偏好，按页面宽度缩放列宽。找不到偏好、数据无效或列数变化时，自动计算列宽。

- `prepare(signal)` 先测量布局，等待已注册的代码高亮、静态代码块插件和当前的 `document.fonts.ready`，再测量一次。插件渲染失败时保留可读源码，并给对应块标记 `data-jot-static-fallback`；调用成功不代表每个插件都渲染成功。
- `prepare` 不等图片加载或解码、之后才请求的字体，也不等 `renderMath` 发起的异步更新。需要同步生成公式 DOM 时，使用 `createKaTeXRenderer()` 并加载 `@jot-md/editor/math.css`。其他资源的等待、分页、打印和截图都由宿主负责。
- `layout()` 只重测已挂载的 DOM；`refreshDiagrams(signal)` 只重跑声明了 `staticOutput: true` 的插件，不重测布局，也不等其他资源。宽度变化时先调用 `layout()`，需要时再刷新图表。
- 取消后，`prepare` 和 `refreshDiagrams` 会立即以 `signal.reason` 拒绝，不等未完成的插件，也不撤回已经应用的内容。组件会丢弃取消后才返回的结果；插件应监听 `signal` 并返回未挂载的节点，不要自行改写已挂载的块。用新调用替换旧调用时，先取消旧调用。

## 事件与子路径导出

| 需求 | 接口 |
| --- | --- |
| 监听已确认的正文变化 | `editor.onDocumentChange(({ value, revision, patch }) => ...)`（在 `revision !== baseRevision` 的修订提交后触发） |
| 监听命令执行 | `editor.onCommandExecuted(({ id, userEvent }) => ...)` |
| 监听本地输入事务 | `input.onInputTransaction` |
| 观测会话状态与耗时指标 | `editor.subscribe(...)`、`editor.events.subscribe(...)`、`observability.onOperation` |
| 表格编程操作与列宽控制 | `editor.insertTable()`、`editor.replaceTableCell()`、`editor.setTableColumnWidth()`、`editor.resetTableLayout()` |

只展示性能指标时可设置 `observability: { detail: "summary", maxOperations: 64 }`。默认使用 `"full"`，保留 200 次操作。精简模式保留标识、耗时、计数与最新分析状态，省略编辑原文、文档补丁和阶段详情，渲染补丁与分析更新数组留空。每次操作只保留最近一次渲染和分析阶段。该设置对实时操作回调与 `editor.events.snapshot` 同时生效，不影响正文变更通知和撤销历史。

<details>
<summary>全部子路径导出说明</summary>

| 子路径 | 用途 |
| --- | --- |
| `@jot-md/editor` | `MarkdownEditor`、核心命令、主题与布局类型、数学/Mermaid/折叠/表格辅助入口 |
| `@jot-md/editor/worker` | `bootstrapEditorWorker` |
| `@jot-md/editor/wasm` | 内置 Rust/Wasm 模块（`editor_wasm.js` 与 `.wasm`） |
| `@jot-md/editor/toolbar` | `createToolbarPlugin` |
| `@jot-md/editor/outline` | `mountOutline`、`createOutlinePlugin` |
| `@jot-md/editor/heading-fold` | `createHeadingFoldPlugin` |
| `@jot-md/editor/mermaid` | `createMermaidPlugin` |
| `@jot-md/editor/mermaid/elk` | `adaptiveFlowcharts` 布局预设与按需加载函数 `loadMermaid` |
| `@jot-md/editor/math` · `/math/lazy` | `createKaTeXRenderer`、`createLazyKaTeXRenderer` |
| `@jot-md/editor/component` · `/commands` · `/table` | 组件、命令注册表与表格命令导出 |
| `@jot-md/editor/render` | `StaticDocumentRenderer` 与底层 DOM 渲染 |
| `@jot-md/editor/adapter` · `/source` · `/preview` · `/observability` | 底层会话、宿主视图与可观测性接口 |
| `@jot-md/editor/styles.css` · `/core.css` · `/math.css` | 样式表文件 |

</details>

## Vite 生产构建建议

在 Vite 中打包生产应用时，请开启 ES 模块 Worker（`worker.format: "es"`）。如需优化首屏产物分块，可将 `@lezer` 与 `@codemirror` 单独拆包：

```js
export default {
  worker: { format: "es" },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "parser-vendor", test: /node_modules[\\/]@lezer[\\/]/, tags: ["$initial"], priority: 2 },
            { name: "editor-vendor", test: /node_modules[\\/]@codemirror[\\/]/, tags: ["$initial"], priority: 1 },
          ],
        },
      },
    },
  },
};
```

## 常见问题排查

- **编辑器高度为 0 或虚拟滚动失效**：检查挂载容器是否有明确高度；若外层是 Flex / Grid 布局，必须为挂载容器加上 `min-height: 0`，避免高度被内部撑开而退化为整页滚动。
- **写了 ```` ```ts ```` 但没有识别为代码块**：请在 `session.syntaxProfile.enabledExtensions` 中加入 `{ id: "commonmark-fence-language", version: "1.0.0" }`。未启用该扩展时，反引号与语言名之间需要一个空格（```` ``` ts ````）。
- **数学公式显示为原始 LaTeX 或排版错乱**：确认已配置 `surface: { renderMath: createLazyKaTeXRenderer() }`，并导入 `@jot-md/editor/math.css`（或在 `installStyles: false` 时导入 `@jot-md/editor/styles.css`）。
- **刚输入完就保存，`confirmedValue` 漏了最后几个字**：保存前请先等待 `await editor.input.settled()`，再读取 `editor.confirmedValue`。
- **Vite 构建或运行报 Worker / `.wasm` 错误**：检查 `vite.config.*` 是否设置了 `worker: { format: "es" }`，且 Worker 使用 `new Worker(new URL("./editor.worker.ts", import.meta.url), { type: "module" })` 引入。

## 延伸阅读

- [编辑器配置与交互](editor.md)
- [Markdown 方言与扩展语法](markdown.md)
- [主题与布局定制](theming.md)
