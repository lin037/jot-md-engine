<p align="center">
  <img src="docs/assets/jot.svg" alt="Jot Markdown Engine" width="72" height="72">
</p>
<h1 align="center">Jot Markdown Engine</h1>
<p align="center">
  框架无关的浏览器 Markdown 编辑器组件，由 CodeMirror 6 与 Rust/WebAssembly 驱动。<br>
  主线程即时输入、Web Worker 增量解析、按视口虚拟渲染，轻松应对兆字节级长文档。
</p>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>
<p align="center">
  <a href="https://lin037.github.io/jot-md-engine/"><strong>在线体验</strong></a> ·
  <a href="docs/zh-CN/guides/package.md">组件接入指南</a> ·
  <a href="docs/zh-CN/README.md">完整文档</a>
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@jot-md/editor"><img src="https://img.shields.io/npm/v/@jot-md/editor?color=086c60" alt="npm version"></a>
  <a href="https://github.com/lin037/jot-md-engine/actions/workflows/ci.yml"><img src="https://github.com/lin037/jot-md-engine/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-426c5a" alt="MIT License"></a>
  <a href="https://codemirror.net/"><img src="https://img.shields.io/badge/CodeMirror-6-1F5F9B?logo=codemirror&amp;logoColor=white" alt="CodeMirror 6"></a>
  <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-B5411A?logo=rust&amp;logoColor=white" alt="Rust"></a>
  <a href="https://wasm-bindgen.github.io/wasm-bindgen/"><img src="https://img.shields.io/badge/WebAssembly-654FF0?logo=webassembly&amp;logoColor=white" alt="WebAssembly"></a>
</p>

## 核心特性

- **五种编辑与预览模式**：支持在 `live-preview`（单栏即时预览与原位编辑）、`split`（默认，左源码右预览对照）、`source`（纯源码）、`preview`（只读虚拟预览）和 `pretext`（排版尺寸诊断视图）之间无缝切换。
- **富文本与表格交互**：支持标准 Markdown 与 GFM 表格（单元格原位编辑、行列增删、拖拽调宽）、可点击任务复选框、删除线、KaTeX 数学公式（`@jot-md/editor/math/lazy`）、Mermaid 图表（`@jot-md/editor/mermaid`）以及可选的行内 `<br>` / `<img>` 标签。
- **专为大文档打造**：主线程由 CodeMirror 6 接管输入、输入法组词（IME）、选区与撤销重做；Web Worker 内的 Rust/Wasm 引擎负责增量语法解析，并只向 DOM 挂载屏幕可见区域的内容。
- **模块化工作台能力**：提供可按需开启的内置工具栏（`@jot-md/editor/toolbar`）、虚拟化大纲（`@jot-md/editor/outline`）、标题折叠（`@jot-md/editor/heading-fold`）、命令面板（`Ctrl+Shift+P`）与快捷键设置界面。
- **框架无关与多语言**：可挂载到任何 DOM 容器（适用于原生 JS/TS、React、Vue、Electron 或 Tauri）。内置中/英文界面，并支持通过 `translations` 扩展其他语言。

## 快速开始

### 1. 安装依赖

```sh
npm install @jot-md/editor
```

### 2. 创建 Web Worker 入口（`src/editor.worker.ts`）

`@jot-md/editor` 在独立 Web Worker 中运行 Rust/Wasm 解析引擎。打包工具需支持 ES Module Worker 与 `.wasm` 资源（使用 Vite 时配置 `worker: { format: "es" }`）：

```ts
import { bootstrapEditorWorker } from "@jot-md/editor/worker";

void bootstrapEditorWorker({
  endpoint: self,
  loadWasm: () => import("@jot-md/editor/wasm"),
});
```

### 3. 挂载编辑器

宿主容器必须有明确的高度（编辑器内部自行管理虚拟滚动），组件卸载时请同步释放 `editor` 和 `worker`：

```ts
import { MarkdownEditor, type MarkdownEditorOptions } from "@jot-md/editor";

type DocumentId = MarkdownEditorOptions["session"]["documentId"];

const worker = new Worker(new URL("./editor.worker.ts", import.meta.url), {
  type: "module",
});

const editor = new MarkdownEditor({
  root: document.querySelector<HTMLElement>("#editor")!, // 例如 style="height: 80vh"
  mode: "live-preview",
  session: {
    endpoint: worker,
    documentId: "note" as DocumentId,
    generation: 1,
    source: "# 我的笔记\n\n从这里开始。\n",
    syntaxProfile: {
      id: "default",
      version: 1,
      // 启用标准 CommonMark 围栏语言写法（如 ```ts）
      enabledExtensions: [{ id: "commonmark-fence-language", version: "1.0.0" }],
    },
  },
  onError: console.error,
});

await editor.open();

// 安全保存：等待后台 Worker 确认输入后读取确认文本
await editor.input.settled();
const markdown = editor.confirmedValue;
```

> **语法提示**：默认情况下，反引号代码块要求语言名前保留空格（如 ```` ``` ts ````）。如果你的文档采用常见的 ```` ```ts ```` 写法，请在 `enabledExtensions` 中启用上例所示的 `commonmark-fence-language`。详见 [Markdown 方言说明](docs/zh-CN/guides/markdown.md)。

完整接入示例（KaTeX、Mermaid、工具栏、大纲、React/SPA 生命周期、样式定制与常见问题排查）请参阅 **[组件接入指南](docs/zh-CN/guides/package.md#快速开始vite--typescript)**。

## 实际应用案例

桌面 Markdown 笔记应用 [Jotiva](https://github.com/lin037/jotiva) 在生产环境中集成了 `@jot-md/editor`。可直接参考它的[编辑器接入代码](https://github.com/lin037/jotiva/blob/main/src/editor/note-editor.ts)。

[![Jotiva 的 macOS 编辑界面，展示多款主题和窗口便签](docs/assets/jotiva-macos-themes.webp)](https://github.com/lin037/jotiva)

## 工作原理

Jot 通过将交互、解析与渲染拆分为三层职责，在兆字节级长文档下依然保持流畅输入：

```mermaid
flowchart LR
    subgraph Main["浏览器主线程"]
        Input["CodeMirror 6<br/>输入、IME、选区与撤销"]
        Session["TypeScript 适配层<br/>串行事务与投影缓存"]
        View["即时预览 / 只读预览<br/>按视口挂载 DOM"]
        Layout["虚拟布局<br/>离屏估高与滚动补偿"]

        Input -->|编辑意图| Session
        Session <-->|视口切片与补丁| View
        Layout <-->|估算与实测高度| View
    end

    subgraph Worker["Web Worker"]
        Engine["Rust / WebAssembly<br/>Rope 缓冲、增量解析与投影"]
    end

    Session <-->|带版本号的通信协议 v1| Engine
```

1. **输入零等待**：按键、输入法选词（IME）与撤销重做全部在主线程 CodeMirror 6 中即时响应，不等待语法解析完成。
2. **基于修订号的异步确认**：编辑改动会附带基准版本号（`baseRevision`）批量发往 Worker 中的 Rust/Wasm 引擎；旧版本迟到的解析或投影响应会被自动丢弃，保证状态一致性。
3. **按视口按需渲染**：只拉取当前屏幕可见区域附近的渲染节点并挂载 DOM，屏外内容通过离屏排版估算保留准确的滚动高度。

深入原理请看 [编辑管线](docs/zh-CN/architecture/editing-pipeline.md)、[通信协议](docs/zh-CN/architecture/protocol.md) 与 [虚拟布局](docs/zh-CN/architecture/virtual-layout.md)。

## 浏览器性能基准

测试于 2026 年 11 月 29 日（UTC+8）进行，使用 Chrome 无头模式、生产构建和约 **1 MiB 的 Markdown 文档**。

| 操作场景 | 画面首次可见 | 正文确认可保存 | 全文解析完成 |
| --- | ---: | ---: | ---: |
| 打开文档 | 17.6 / 29.9 ms | 71.4 / 112.7 ms | 241.2 / 323.2 ms |
| 输入单字 | 12.6 / 14.2 ms | 18.2 / 24.4 ms | 18.2 / 24.4 ms |
| 滚动到新区域 | 23.1 / 24.7 ms | — | — |
| 在段落内粘贴短文本 | 12.8 / 14.0 ms | 15.6 / 21.0 ms | 15.6 / 21.0 ms |
| 查找到文末匹配 | 83.2 / 146.1 ms | — | — |
| 撤销段内编辑 | 15.6 / 17.9 ms | 8.8 / 22.5 ms | 8.8 / 22.5 ms |
| 重做段内编辑 | 15.9 / 21.4 ms | 8.1 / 22.3 ms | 8.1 / 22.3 ms |
| 一次性插入整份 1 MiB 文本 | 22.3 / 24.3 ms | 68.8 / 110.4 ms | 202.9 / 361.2 ms |
| 整份 1 MiB 文本粘贴事件 | 31.7 / 32.8 ms | 67.2 / 109.2 ms | 193.5 / 334.5 ms |
| 在已有 1 MiB 文档开头再插入 1 MiB | 20.0 / 27.4 ms | 110.6 / 139.7 ms | 283.5 / 361.8 ms |

*单元格格式为「中位数 / 最大值」，单位为毫秒。共测两轮，每轮预热 1 次、采样 5 次。测试方法与复测命令见 [性能基准说明](benchmarks/README.zh-CN.md)。*

<details>
<summary>测试环境与指标口径说明</summary>

- **运行环境**：Apple M3、macOS（Darwin 25.1.0）、Chrome 158.0.8127.37 无头模式、1100 × 850 视口，测试样本为 1,048,985 字节的混合 Markdown。
- **画面首次可见**：从操作触发到页面连续两帧呈现目标内容的时间。
- **正文确认可保存**：从操作触发到 Rust/Wasm Worker 确认修订、宿主可安全读取 `editor.confirmedValue` 的时间。
- **全文解析完成**：后台增量语法分析覆盖完整文档的时间。

</details>

## 文档导航

| 主题 | 文档入口 |
| --- | --- |
| 安装、API、插件、国际化与打包 | [组件接入指南](docs/zh-CN/guides/package.md) |
| 编辑模式、快捷键、表格、大纲与保存 | [编辑器配置与交互](docs/zh-CN/guides/editor.md) |
| 支持的 Markdown 语法与扩展规则 | [Markdown 方言说明](docs/zh-CN/guides/markdown.md) |
| CSS 变量、排版指标与样式定制 | [主题与布局定制](docs/zh-CN/guides/theming.md) |
| 编辑管线、通信协议与虚拟布局 | [技术文档目录](docs/zh-CN/README.md) |
| 参与贡献、本地开发与测试 | [贡献指南](CONTRIBUTING.zh-CN.md) · [开发与测试指南](docs/zh-CN/contributing/development.md) |

## 从源码构建

如需参与本项目开发或本地构建产物，请准备 **Node.js >= 22.13**、**pnpm 11.11.0** 和 **rustup**（自动安装 `rust-toolchain.toml` 指定的 Rust 工具链及 `wasm32-unknown-unknown` 目标）：

```sh
git clone https://github.com/lin037/jot-md-engine.git
cd jot-md-engine
cargo install wasm-bindgen-cli --version 0.2.126 --locked
pnpm install --frozen-lockfile
pnpm run demo:dev
```

启动后访问 `http://127.0.0.1:4173/` 即可本地体验交互式 Demo。

从源码构建可发布的 npm 组件包并运行独立安装校验：

```sh
pnpm run build:editor
pnpm run package:verify
```

## 致谢与许可证

感谢 [CodeMirror 6](https://codemirror.net/)、[Lezer](https://lezer.codemirror.net/)、[Rust](https://www.rust-lang.org/)、[wasm-bindgen](https://wasm-bindgen.github.io/wasm-bindgen/)、[KaTeX](https://katex.org/)、[Mermaid](https://mermaid.js.org/) 和 [Tabler Icons](https://tabler.io/icons) 等开源项目。Jot 的离屏排版估算思路借鉴了 [Pretext](https://github.com/chenglou/pretext)。

本项目源码采用 [MIT 许可证](LICENSE)；随发布包分发的第三方字体、样式与依赖声明见 [THIRD-PARTY-NOTICES.txt](packages/editor/THIRD-PARTY-NOTICES.txt)。
