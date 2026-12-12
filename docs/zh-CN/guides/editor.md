# 编辑器配置与交互

[English](../../guides/editor.md) · **简体中文**

本文介绍 `MarkdownEditor` 的编辑模式、只读控制、键盘快捷键、搜索替换、表格操作、标题折叠、大纲导航、焦点切换与安全保存机制。安装与插件接入示例见[组件接入指南](package.md)。

## 编辑模式与只读状态

`MarkdownEditor` 默认使用双栏模式 `split`（左侧 CodeMirror 源码，右侧由 `surfaceMode` 指定的渲染视图）。

- 调用 `await editor.setMode("live-preview")` 可在 `"live-preview"`、`"split"`、`"source"`、`"preview"` 和 `"pretext"` 之间切换。
- 在 `split` 模式下，可通过 `await editor.setSurfaceMode("pretext")` 切换右侧预览视图。
- 调用 `editor.setReadOnly(true)`（或初始化时设置 `input: { readOnly: true }`）会锁定编辑，但保留 CodeMirror 选区与搜索功能（可通过 `editor.canEdit` 判断当前是否可编辑）。如果不需要任何源码输入区，直接使用 `mode: "preview"`。
- `await editor.open()` 完成后，可调用 `editor.setValue(markdown)` 从外部整体替换正文。

## 键盘快捷键与搜索

在编辑器内打开命令面板（`Ctrl+Shift+P`）即可按名称或命令 ID 查找操作，也可打开快捷键设置面板。下表中 macOS 的 `Ctrl` 指 Control（`⌃`），`⌘` 指 Command，`⌥` 指 Option。

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 打开命令面板 | `Ctrl+Shift+P` | `Ctrl+Shift+P` |
| 查找 / 替换 | `⌘F` / `Ctrl+Shift+H` | `Ctrl+F` / `Ctrl+Shift+H` |
| 下一个 / 上一个匹配 | `Ctrl+G` / `Ctrl+Shift+G` | `F3` / `Shift+F3` |
| 跳转到源码行 | `Ctrl+Shift+L` | `Ctrl+Alt+G` |
| 选中下一个相同文本 | `Ctrl+Shift+D` | `Ctrl+D` |
| 撤销 / 重做 | `⌘Z` / `⌘Shift+Z` | `Ctrl+Z` / `Ctrl+Shift+Z` |
| 在当前块后 / 前继续编辑 | `⌘Enter` / `⌘Shift+Enter` | `Ctrl+Enter` / `Ctrl+Shift+Enter` |
| 切换到即时预览 | `Ctrl+Shift+E` | `Ctrl+E` |
| 加粗 / 斜体 | `⌘B` / `⌘I` | `Ctrl+B` / `Ctrl+I` |
| 行内代码 / 插入链接 | `Ctrl+Shift+C` / `Ctrl+Shift+K` | `` Ctrl+` `` / `Ctrl+K` |
| 切换任务列表 | `Ctrl+Shift+9` | `Ctrl+Shift+9` |
| 切换任务完成状态 | `⌘⌥Enter` | `Ctrl+Alt+Enter` |
| 设置 1 至 6 级标题 | `⌘1`–`⌘6` | `Ctrl+Alt+1`–`Ctrl+Alt+6` |
| 折叠 / 展开当前标题（需启用插件） | `Ctrl+Shift+O` | `Ctrl+Alt+F` |

如果浏览器将 Command 加数字用于切换标签页，可以通过标题工具栏设置级别，或在编辑器快捷键设置中改用其他键位。

### 打开光标处的链接

将单个光标放在 Markdown 链接或自动链接内，macOS 按 `⌘Enter`，Windows 和 Linux 按 `Ctrl+Enter`。也可以从命令面板运行 `link.open`。链接成功打开时，该快捷键优先于「在当前块后继续编辑」。

宿主可通过 `livePreview.onOpenLink` 接管打开链接的动作。默认在新标签页打开。

### 查看图片

在即时预览中，将鼠标停在图片上，点击右上角的预览图标查看大图。预览器可按文档顺序切换上一张和下一张、放大或缩小、切换原始尺寸，以及复制当前图片的源码。单击图片本体可编辑 Markdown。按 Esc 或点击关闭，回到原来的光标位置。

### 搜索与替换

搜索直接针对 Markdown 源码进行。在即时预览模式下，系统会优先高亮已渲染内容；若命中隐藏标记或公式内部源码，会自动临时展开对应块以便查看与编辑。全部替换可一次撤销，只读模式下同样支持查找。

在预览和 Pretext 模式下，查找不会切换视图。按 Enter 和 Shift+Enter 跳转到下一项和上一项，不改变编辑选区。当前命中会在预览中高亮；命中内容没有对应的显示文字时，则标记所在节点。替换文本需使用可编辑视图。

### 自定义快捷键

每个编辑器实例拥有独立的命令注册表，可在运行时修改或禁用快捷键：

```ts
editor.commands.configureShortcuts({
  "format.bold": null, // 禁用加粗快捷键
  "format.italic": "Mod-Shift-i", // 修改绑定（Mod 在 macOS 为 Command，其余平台为 Ctrl）
});
```

编辑器应用改键前会检查冲突。要跨会话记住用户改过的键位，请持久化传给 `configureShortcuts` 的配置对象，下次初始化编辑器时再重新应用。

## 列表、任务与图片

- **任务列表**：选中行后按 `Ctrl+Shift+9`（`format.task-list`）添加或移除任务标记；光标位于任务项或其续行时，按 `⌘⌥Enter` / `Ctrl+Alt+Enter`（`task.toggle-checked`）或直接在即时预览中点击复选框即可切换完成状态。
- **重排有序列表编号**：在有序列表项内通过命令面板或工具栏执行 `list.renumber`，即可从首项序号开始自动顺延编号（例如 `9) A / 2) B / 2) C` 变为 `9) A / 10) B / 11) C`），同时保留原有分隔符与嵌套结构，支持一次撤销。
- **图片处理**：通过 `MarkdownEditorOptions.saveImage` 与 `resolveImageSrc` 接入持久化上传与地址解析逻辑，详见[图片粘贴与插入](package.md#图片粘贴与插入)。

## 表格交互与列宽

表格基于标准 Markdown 管道语法，支持在即时预览中直接点击单元格编辑。在即时预览末格按 `Tab` 会自动新增一行并聚焦新行首格，在末行按 `Enter` 可继续向下移动或离开表格。

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 下一格 / 上一格 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| 下一行同列 / 上一行同列 | `Enter` / `Shift+Enter` | `Enter` / `Shift+Enter` |
| 同列向上 / 向下 | `⌥↑` / `⌥↓` | `Alt+↑` / `Alt+↓` |
| 在下方插入行 / 在右方插入列 | `Ctrl+Shift+↓` / `Ctrl+Shift+→` | `Ctrl+Alt+↓` / `Ctrl+Alt+→` |
| 删除行 / 删除列 | `⌘⌥Backspace` / `⌘⌥Shift+Backspace` | `Ctrl+Alt+Backspace` / `Ctrl+Alt+Shift+Backspace` |
| 清空当前单元格 | `⌥Shift+Backspace` | `Alt+Shift+Backspace` |

### 列宽策略与持久化

通过 `surface.table` 配置列宽策略（未单独配置 `livePreview.table` 时两者共享）：

- `"content"`（默认）：按单元格内容自适应宽度。设置大于 `0` 的 `fillRatio` 可指定表格占容器的最小比例，多余空间优先分配给有换行收益的列。
- `"adaptive"`：按容器可用宽度分配各列宽度，使表格适配视口。
- `"fixed"`：完全采用宿主指定的固定列宽，停止自动内容测量。

自适应模式下拖动表头分隔线，左右两列共享原有宽度，其他列保持不动。最小列宽之和超过容器宽度时可以横向滚动。聚焦分隔线后按左右方向键可微调，双击或按 Enter 可恢复整张表的自动列宽。

将下面的返回值传给 `surface.table`。宿主提供文档标识和表格识别函数，组件负责测量、拖拽和恢复。示例使用 localStorage。

```ts
import type { TableLayoutOptions, TableWidthStorage } from "@jot-md/editor/table";

const storage: TableWidthStorage = {
  load(key) {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  },
  save(key, preference) {
    if (preference) localStorage.setItem(key, JSON.stringify(preference));
    else localStorage.removeItem(key);
  },
};

function tableOptions(documentKey: string, identify: (offset: number) => string | undefined): TableLayoutOptions {
  return {
    mode: "adaptive",
    resolveTableKey({ sourceRange }) {
      const table = identify(sourceRange.from);
      return table && JSON.stringify(["table-v1", documentKey, table]);
    },
    widthStorage: storage,
  };
}
```

`identify` 应在已解析的文档结构中查找稳定标识，例如章节和表头的指纹。无法区分同名表格时返回 `undefined` 可跳过持久化。单独使用偏移量或运行时 ID 无法保证跨会话稳定。异步存储可提前加载当前文档的偏好，`load` 同步读内存，`save` 异步提交。

`TableWidthPreference` 仅含列数 `columns`、基准宽度 `basis` 和手动调整的 `widths`（列下标、CSS 像素宽度）。`basis` 为正时按可用宽度缩放，零表示保留像素值。拖动松手或键盘调整后才保存，重置时传入 `null`。自动测量、滚动和缩放不会写入。Markdown 内容保持不变。旧的 `resolveColumnWidths` 仍可提供像素值或 `"auto"`，`onLayoutChange` 继续提供包含自动测量的完整布局快照。

## 组件间焦点导航

宿主可以为编辑器正文、文档大纲和工具栏配置焦点切换快捷键：

```ts
editor.commands.configureShortcuts({
  "focus.editor": "Mod-Shift-7",
  "focus.outline": "Mod-Shift-8",
  "focus.toolbar": "Mod-Shift-0",
});
```

- **大纲聚焦后**：`↑`/`↓` 切换可见标题，`←`/`→` 收起或展开子标题，`Home`/`End` 跳至首尾，`Enter` 跳转到对应正文位置。
- **工具栏聚焦后**：`←`/`→`、`Home`/`End` 移动焦点，`Enter` 或 `Space` 执行操作。
- **返回编辑器**（`focus.editor`）：在编辑模式下恢复光标与选区，在只读预览模式下聚焦滚动视口。

应用自身的扩展面板也可以通过 `editor.registerFocusTarget("focus.<name>", scopeElement, () => targetElement)` 接入同一套焦点快捷键体系：在 `scopeElement` 内监听焦点快捷键并将焦点移至返回的目标元素，同时返回一个注销函数（在 `editor.dispose()` 时也会自动清理）。

## 标题折叠

注册 `createHeadingFoldPlugin()` 即可启用标题折叠。折叠范围从标题下一行起至下一个同级或更高级标题之前。折叠状态在各视图间同步且仅影响显示，全选仍包含已折叠内容，搜索命中折叠区时会自动展开。

## 安全保存与实例生命周期

`editor.value` 反映 CodeMirror 中尚未确认的当前文本，而 `editor.confirmedValue` 才是 Rust/Wasm 引擎已确认的最新文本。执行保存前（并确保输入法已结束选词），请先等待本轮编辑提交：

```ts
await editor.input.settled();
const revision = editor.revision;
const markdown = editor.confirmedValue;
await saveToHost(revision, markdown);
```

- 仅当写入成功后且期间未产生新修改时，才将界面标记为“已保存”。
- `value` 与 `confirmedValue` 均使用 LF（`\n`）换行。需要还原原文件的逐行换行符时，从[协议快照](../architecture/protocol.md#请求与响应信封)读取 `lineEndings`。
- 组件卸载或页面关闭时，先调用 `editor.dispose()` 清理监听与视图，再调用 `worker.terminate()` 释放 Worker。

关于 CSS 变量、排版尺寸与样式定制，请阅读[主题与排版定制](theming.md)。
