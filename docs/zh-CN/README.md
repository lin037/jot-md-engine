# Jot 文档中心

[English](../README.md) · **简体中文**

## 接入 `@jot-md/editor` 组件

如果你希望在自己的网页或桌面应用中集成 Markdown 编辑器，请从这里开始：

- [组件接入指南（`@jot-md/editor`）](guides/package.md) — 安装、Vite / React 快速开始、插件、国际化、子路径 API 与常见问题排查
- [编辑器配置与交互](guides/editor.md) — 编辑模式、只读控制、快捷键、搜索替换、表格列宽、大纲、焦点导航与安全保存
- [Markdown 方言与扩展语法](guides/markdown.md) — 支持的语法、代码围栏（`commonmark-fence-language`）、行内 HTML（`html-inline`）、引用与列表续行
- [主题与排版定制](guides/theming.md) — CSS 变量、深浅主题配色、排版指标、大纲/工具栏变量与样式隔离约束

## 架构与内部原理

如果你想了解主线程输入、Worker 解析与虚拟滚动是如何协同工作的：

- [编辑管线](architecture/editing-pipeline.md) — 从按键输入到 Rust/Wasm 确认与 DOM 更新
- [通信协议](architecture/protocol.md) — 主线程、Worker 与 Wasm 之间的消息契约与修订一致性
- [虚拟布局与滚动](architecture/virtual-layout.md) — 投影窗口、离屏高度估算与滚动位置补偿
- [工程不变量与常见陷阱](architecture/regressions.md) — 解析、输入法、表格与虚拟滚动中的关键约束

## 参与源码开发与贡献

如果你准备从源码编译、调试或提交 PR：

- [贡献指南](../../CONTRIBUTING.zh-CN.md) — 提交 Issue 与 Pull Request 流程
- [开发与测试指南](contributing/development.md) — 源码目录结构、Rust/TS/浏览器测试分层与 `md-inspect` 调试工具
- [编码规范与检查](contributing/code-style.md) — 代码约定、注释规范与本地检查命令
- [发布与部署手册](contributing/releasing.md) — npm 发包与 Demo 站点部署流程
