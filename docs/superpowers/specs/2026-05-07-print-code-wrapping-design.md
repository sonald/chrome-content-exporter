# 打印式 PDF 代码块长行换行设计

## 背景

在测试 X Article 页面 `https://x.com/LLMJunky/article/2049871598883115376` 时，内嵌代码片段在打印式 PDF 中会丢失右侧内容。截图显示代码块正文保持单行横向滚动，但进入打印/PDF 后，纸面不会展开滚动区域，超出页面宽度的字符被裁掉。

这不是 X 单站点问题，而是“屏幕阅读”和“打印输出”之间的通用冲突：

- 屏幕阅读时，代码块使用 `overflow-x: auto` 和 `white-space: pre` 可以保留原始缩进、长命令、长 URL、表格代码等横向结构。
- 打印输出时，浏览器不会把横向滚动区域自动分页或展开，因此超出纸面宽度的内容不可见。
- 对比多个文档站点后可以看到两类策略：MDN 的部分语法块用 `pre-wrap` 保证可见性；GitHub Docs、Markdown Guide 等站点更偏向屏幕横向滚动。当前扩展需要导出完整内容，因此打印模式应优先保证可见性。

## 目标

打印式 PDF 中，所有代码块的内容必须完整可见。长行应自动软换行，而不是被纸面宽度裁切。

屏幕阅读体验保持现状：reader 页面里的代码块继续支持横向滚动，尽量保留源站代码排版和语法高亮。

## 非目标

- 不改变 X、Medium、generic、arXiv 等提取器的代码块识别逻辑。
- 不在本次设计中新增用户开关。
- 不把代码块转换成图片，也不为代码块生成独立横向页面。
- 不调整图片 PDF、长图、EPUB 的导出语义，除非实现时发现它们复用同一打印样式并受到影响。

## 推荐方案

采用 print-only CSS 修复：只在 `@media print` 下覆盖代码块排版，让打印式 PDF 使用软换行策略。

核心规则：

- 对 `.article pre`、`.article pre code`、`.article.site-x-v2 .xv2-code`、`.article.site-x-v2 .xv2-code code`、`.article.site-medium .mdv1-code`、`.article.site-medium .mdv1-code code` 统一设置打印安全样式。
- 打印时取消横向滚动：`overflow: visible`。
- 打印时保留已有换行和缩进，同时允许长行换行：`white-space: pre-wrap`。
- 对超长 token、URL、命令参数、base64、JSON 字符串等内容允许在必要位置断开：`overflow-wrap: anywhere`。
- 打印时允许代码块跨页，避免长代码块因为整块避让分页而导致空白、挤压或裁切。

屏幕 CSS 不变。这样正常阅读时仍然可以横向滚动查看代码，打印时才切换到“内容完整优先”模式。

## 备选方案

### 导出前临时加 print-safe class

点击“打印式 PDF”时，先给 article 根节点加一个 print-safe class，再调用 `window.print()`。这个方案便于未来做成用户开关，但当前没有必要引入额外状态：`@media print` 已经能准确表达这次需求。

### 代码块截图或横向页面

将代码块截图，或在 PDF 中为代码块生成独立横向页面。这个方案排版保真度更高，但会降低复制文本能力，并明显增加分页、缩放、导出状态和测试复杂度。对当前目标来说过重。

## 架构和数据流

当前链路保持不变：

1. popup/background 触发内容提取。
2. content extractor 将正文保存为 `ExtractedArticle.contentHtml`。
3. reader 页面渲染 `contentHtml`。
4. 用户点击“打印式 PDF”。
5. `exportPrintPdf()` 调用 `window.print()`。
6. 浏览器应用 `@media print` 样式生成 PDF。

本设计只改变第 6 步的代码块打印布局。提取器仍负责识别和保留代码内容，reader 仍负责渲染，print CSS 负责把屏幕布局转换成纸面布局。

## 组件边界

- `src/reader/reader.css`：新增打印模式代码块规则，是本次主要实现位置。
- `src/exporters/export-print-pdf.ts`：保持不变，继续只调用 `window.print()`。
- `src/content/x-site-extractor.ts`、`src/content/medium-site-extractor.ts`、`src/content/*renderer.ts`：保持不变，除非实现验证发现内容在提取阶段已经缺失。

## 错误处理和兼容性

如果某些浏览器对 `overflow-wrap: anywhere` 的打印支持不完整，`white-space: pre-wrap` 仍会覆盖大部分长行场景。实现时可以同时设置 `word-break: break-word` 作为兼容兜底，但不要使用会破坏所有字符间距的 aggressive `word-break: break-all` 作为默认策略。

代码块语法高亮 span 不应被移除。打印样式只改变布局，不改变 token span 和颜色类。

## 测试计划

### 单元或静态回归

增加 reader CSS 相关回归，覆盖这些选择器在 `@media print` 下存在打印安全规则：

- 普通 `pre code`
- X Article 的 `.xv2-code code`
- Medium 的 `.mdv1-code code`

测试应构造包含超长单行代码的 HTML/CSS 片段，验证打印样式包含 `white-space: pre-wrap`、`overflow: visible`、`overflow-wrap: anywhere` 或等价策略。

### 真实浏览器验证

使用真实浏览器和当前扩展构建进行抽样：

- X Article：`https://x.com/LLMJunky/article/2049871598883115376`
- GitHub Docs workflow syntax 页面
- Markdown Guide extended syntax 或 MDN white-space 页面

验证项：

- reader 屏幕模式仍能横向滚动长代码块。
- 打印预览或导出的 PDF 中，长代码行不会在右侧被裁切。
- 代码块语法高亮和基本边框背景仍可接受。

## 验收标准

- 打印式 PDF 中，长代码行内容完整可见。
- 屏幕阅读模式的代码块横向滚动行为不回退。
- X/Medium/generic 代码块都走同一套打印安全规则。
- 不引入新的导出状态或用户设置。
- 单元/静态回归和一次真实浏览器抽样验证通过。
