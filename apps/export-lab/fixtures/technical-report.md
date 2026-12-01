# 文档导出实验
A mixed technical report for validating page breaks, columns, and asset rendering. **正文仍然可搜索和复制**。

## 01 设计目标
从固定文档版本读取语义节点。表格、图片与图表沿用 Markdown 的结构，输出层负责纸张、字体、边距和栏流。Two-column body text makes room for a full-width figure without shrinking its labels.

![Architecture](./architecture.svg)

## 02 流程与公式
The runtime gives priority to the current viewport; the export job uses a separate snapshot.
The inline formula $E=mc^2$ should stay in the sentence and the report must retain this [reference link](https://example.org/reference).

```mermaid
flowchart LR
    A[Confirmed Markdown] --> B[Semantic nodes]
    B --> C[Page and columns]
    C --> D[Searchable PDF]
    C --> E[Page images]
    B --> F[Continuous image]
```

$$
\sum_{k=1}^n k = \frac{n(n+1)}{2}
$$

## 03 长表格
Read the table from the first row through the last. The header must repeat on continuation pages.

| Trace ID | 状态 / Status | 页内行为 |
| --- | --- | --- |
| trace-01 | 已完成 | 保留行边界与顺序 |
| trace-02 | 已完成 | 保留行边界与顺序 |
| trace-03 | 已完成 | 保留行边界与顺序 |
| trace-04 | 已完成 | 保留行边界与顺序 |
| trace-05 | 已完成 | 保留行边界与顺序 |
| trace-06 | 已完成 | 保留行边界与顺序 |
| trace-07 | 已完成 | 保留行边界与顺序 |
| trace-08 | 已完成 | 保留行边界与顺序 |
| trace-09 | 已完成 | 保留行边界与顺序 |
| trace-10 | 已完成 | 保留行边界与顺序 |
| trace-11 | 已完成 | 保留行边界与顺序 |
| trace-12 | 已完成 | 保留行边界与顺序 |
| trace-13 | 已完成 | 保留行边界与顺序 |
| trace-14 | 已完成 | 保留行边界与顺序 |
| trace-15 | 已完成 | 保留行边界与顺序 |
| trace-16 | 已完成 | 保留行边界与顺序 |
| trace-17 | 已完成 | 保留行边界与顺序 |
| trace-18 | 已完成 | 保留行边界与顺序 |
| trace-19 | 已完成 | 保留行边界与顺序 |
| trace-20 | 已完成 | 保留行边界与顺序 |
| trace-21 | 已完成 | 保留行边界与顺序 |
| trace-22 | 已完成 | 保留行边界与顺序 |
| trace-23 | 已完成 | 保留行边界与顺序 |
| trace-24 | 已完成 | 保留行边界与顺序 |
| trace-25 | 已完成 | 保留行边界与顺序 |
| trace-26 | 已完成 | 保留行边界与顺序 |
| trace-27 | 已完成 | 保留行边界与顺序 |
| trace-28 | 已完成 | 保留行边界与顺序 |
| trace-29 | 已完成 | 保留行边界与顺序 |
| trace-30 | 已完成 | 保留行边界与顺序 |
| trace-31 | 已完成 | 保留行边界与顺序 |
| trace-32 | 已完成 | 保留行边界与顺序 |
| trace-33 | 已完成 | 保留行边界与顺序 |
| trace-34 | 已完成 | 保留行边界与顺序 |
| trace-35 | 已完成 | 保留行边界与顺序 |
| trace-36 | 已完成 | 保留行边界与顺序 |
| trace-37 | 已完成 | 保留行边界与顺序 |
| trace-38 | 已完成 | 保留行边界与顺序 |
| trace-39 | 已完成 | 保留行边界与顺序 |
| trace-40 | 已完成 | 保留行边界与顺序 |
| trace-41 | 已完成 | 保留行边界与顺序 |
| trace-42 | 已完成 | 保留行边界与顺序 |
| trace-43 | 已完成 | 保留行边界与顺序 |
| trace-44 | 已完成 | 保留行边界与顺序 |
| trace-45 | 已完成 | 保留行边界与顺序 |
| trace-46 | 已完成 | 保留行边界与顺序 |
| trace-47 | 已完成 | 保留行边界与顺序 |
| trace-48 | 已完成 | 保留行边界与顺序 |
| trace-49 | 已完成 | 保留行边界与顺序 |
| trace-50 | 已完成 | 保留行边界与顺序 |
| trace-51 | 已完成 | 保留行边界与顺序 |
| trace-52 | 已完成 | 保留行边界与顺序 |
| trace-53 | 已完成 | 保留行边界与顺序 |
| trace-54 | 已完成 | 保留行边界与顺序 |
| trace-55 | 已完成 | 保留行边界与顺序 |
| trace-56 | 已完成 | 保留行边界与顺序 |
| trace-57 | 已完成 | 保留行边界与顺序 |
| trace-58 | 已完成 | 保留行边界与顺序 |
| trace-59 | 已完成 | 保留行边界与顺序 |
| trace-60 | 已完成 | 保留行边界与顺序 |
| trace-61 | 已完成 | 保留行边界与顺序 |
| trace-62 | 已完成 | 保留行边界与顺序 |
| trace-63 | 已完成 | 保留行边界与顺序 |


## 04 断页后的确认
After the forced page break, the next heading begins on a fresh page. The PNG preview and the PDF share the same pagination.

> 检查引用、嵌套列表、代码和中英文混排。

- [x] 保留语义
  - Preserve nested items.
- [ ] Record layout measurements.

```text
read snapshot
project blocks
draw page
write output
```

Final report marker. 验证结束。
