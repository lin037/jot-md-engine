# 浏览器性能基准

[English](README.md) · **简体中文**

本套件在生产构建与无头 Chromium 环境下，对真实 `MarkdownEditor`（即时预览、CodeMirror 6 与 Rust/Wasm Web Worker）进行端到端性能测量。每次采样都会创建全新的编辑器与 Worker 实例，并使用离线生成的确定性混合样本。

## 运行基准测试

在仓库根目录执行：

```sh
# 运行默认全套基准（约 1 MiB 混合 Markdown，1 次预热 + 5 次采样）
pnpm run benchmark

# 跳过重建，指定单场景、样本字节数与输出路径
pnpm run benchmark --no-build --scenario cursor-insert --bytes 4194304 --samples 3 --output dist/benchmark-reports/cursor-4m.json

# 快速冒烟测试
pnpm run benchmark --no-build --bytes 65536 --samples 1 --output dist/benchmark-reports/smoke.json
```

如需指定 Chrome/Chromium 路径，可设置 `CHROME_BIN`。测试报告默认输出至 `dist/benchmark-reports/browser.json`，包含原始采样、中位数、最近秩 P95 和最大值、浏览器信息与 Wasm 哈希。

用 `--scenario replace-all-fences`、`replace-all-text`、`replace-all-dense` 可单独运行 1 MiB 的围栏、普通文本和连续字符全部替换。连续字符样本在同一行逐字替换。记录命令同步耗时、首次可见时间、可保存时间和从点击到浏览器文件流写入关闭的总耗时，并核对 Rust 快照、文件读回、一次撤销与重做。

## 静态表格排版

`pnpm run benchmark --scenario static-tables --samples 10` 固定使用 200 张两列表格（83,600 字节），忽略 `--bytes`。真实 Worker 完成投影、DOM 挂载后才开始计时。每次布局后读取几何尺寸，最后校验表格铺满容器且正文列更宽。数据不包含解析、PDF 排版、下载和桌面应用启动。

2026-12-12，Apple M3、Chrome 158、1100 × 850，预热 1 次后采样 10 次。对照组在 `bef483c` 上使用同一基准。改动将逐表读写分成统一测量和统一写入，并在同一文档内复用测字画布。小样本的最近秩 P95 等于最大值。[原始样本](static-tables-2026-12-12.json)

| 阶段 | 中位数（毫秒） | P95（毫秒） |
| --- | ---: | ---: |
| 首次布局 | 45.05 → 20.65 | 67.1 → 32.0 |
| 原宽度重复布局 | 4.4 → 1.5 | 6.8 → 1.7 |
| 缩至 66% 宽 | 41.7 → 11.5 | 62.7 → 15.1 |

第二轮同样采样 10 次，三项中位数依次为 19.40、1.40、11.25 毫秒。

## 测试场景

| 场景 | 测量内容 |
| --- | --- |
| **段内粘贴** | 在已有文档的段落内粘贴短文本，核对正文、可见结果和确认修订。 |
| **跨屏查找** | 从文首设置查询并执行查找，直到唯一的文末匹配出现在视口，核对选区。 |
| **撤销、重做** | 分别测量撤销或重做一次段内编辑，校验所见文本、整篇正文及修订。前置编辑不计时。 |
| **打开文档** | 以约 1 MiB 文档作为初始内容，从创建编辑器实例开始计时。 |
| **单字输入** | 在已打开并完成解析的 1 MiB 文档中输入单个字符。 |
| **选字替换** | 在解析完成的文档开头附近选中一个字符，输入等长的新字符。 |
| **滚动浏览** | 发送真实滚轮事件，核对视口偏移与新进入区域的内容渲染。 |
| **一次性插入** | 向空编辑器发送一次可信 `Input.insertText` 全量文本载荷。 |
| **粘贴事件** | 在页面内构造包含完整载荷的 `ClipboardEvent`，测量组件与 CodeMirror 的粘贴处理耗时（不含系统剪贴板耗时）。 |
| **文首大段插入** | 在已完成解析的 1 MiB 文档开头再插入一份 1 MiB 文本，并模拟插入后立即执行 `input.settled()` 与 `confirmedValue` 落盘校验。 |
| **拖放** | 通过 CDP 发送完整浏览器拖放事件序列。 |

## 首开与文档切换

用 `pnpm run benchmark --scenario first-edit --samples 5` 测首开。用 `switch-document` 测从已打开文档切到需要新建编辑器和 Worker 的文档，用 `switch-back` 测切回宿主保留的编辑器实例。测试从已加载的基准页开始。前两类每次新建 Worker，浏览器可复用静态资源缓存。切回测试在计时前准备好两个编辑器。

每个样本记录 `visibleMs`（正文可见）、`openReadyMs`（Worker 确认打开）、`firstInputMs`（首次输入被编辑器接收）、`inputVisibleMs`（输入结果可见）、`saveReadyMs`（首笔编辑可保存）和 `savedMs`（浏览器文件写入完成）。`firstAttemptMs` 记录可见编辑器获得焦点并准备发送首个按键的时间。若首个按键丢失，报告记为 `firstAttemptDropped: 1`，等待打开后重试以保留保存耗时。测试还对比 Worker 快照与文件读回结果，并检查光标位置。

2026-12-12，以上述 M3 和 Chrome 158 运行约 1 MiB 的 [first-edit 样本](first-edit-2026-12-12.json)。预热一次后 5 次均接收首个输入，输入结果可见的中位数 / P95 为 50.1 / 59.0 毫秒，首次可保存为 111.8 / 157.0 毫秒。这是组件基线，不含桌面启动。

## 指标定义与有效性校验

- `visibleMs`（**画面首次可见**）：从操作触发到页面连续两帧呈现目标内容的时间（记录首帧时刻）。
- `confirmedMs`（**正文确认可保存**）：从操作触发到 Rust/Wasm Worker 确认修订、宿主可安全读取 `editor.confirmedValue` 的时间。
- `parsedMs`（**全文解析完成**）：从操作触发到后台增量语法分析覆盖全文的时间。
- `afterConfirmMs`：`confirmedMs` 与 `parsedMs` 之间的间隔（同时返回时记为 `0`）。
- `searchCommandMs` 是设置查询和执行查找命令的同步耗时；`afterSearchCommandMs` 是命令返回到命中首次可见的时间，包含视口投影和绘制等待。

每个样本都会检查视口，并核对编辑区和 `confirmedValue` 是否和预期一致。文档开头插入的场景还会读取 Rust 快照，把保存的文件读回来比对。[基准结果](../README.zh-CN.md#浏览器性能基准)

## 操作记录的内存开销

先执行 `pnpm build:editor`，再执行 `node --expose-gc benchmarks/observer-memory.mjs`。脚本分别向两种模式传入 20 次内容各异的 1 MiB ASCII 插入，校验累计输入量和记录中保留的编辑原文长度。回收后的堆增量只用于估算观测器开销，不包括正文、撤销历史与界面。
