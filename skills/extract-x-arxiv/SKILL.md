---
name: extract-x-arxiv
description: 用于诊断与修复 X（status/article）和 arXiv HTML 的正文提取、清洗、渲染与导出回归问题。触发场景包括布局崩坏、图片丢失、翻译样式丢失、内嵌帖子重复、EPUB 结构错误等。
allowed-tools:
  - shell
  - agent-browser
---

# extract-x-arxiv

## 适用范围与非目标

适用范围：
- `x.com` / `twitter.com` 的 `/status/:id`、`/article/:id`。
- `arxiv.org/html/*` 页面。
- 与上述页面相关的提取、清洗、Reader 渲染、导出回归。

非目标：
- 绕过登录、风控或权限限制。
- 展开完整 thread（只保证主帖/主文稳定提取）。
- 处理 `chrome://`、`chrome-extension://`、内置 PDF 阅读器等受限页面。

## 快速决策树（X / arXiv）

1. 判断 URL：
- 若命中 `x.com|twitter.com` 且路径为 `/status/:id` 或 `/article/:id`：只走 X 专项提取。
- 若命中 `arxiv.org/html/*`：走 arXiv 站点适配与结构化清洗。
- 其他站点：不使用本技能。

2. X 页面硬规则：
- 禁止回退到 generic adapter 或 Readability。
- 失败时返回明确错误：
  `该 X 页面当前无法稳定提取正文（可能需要登录或页面结构已变化）。建议使用浏览器原生打印。`

3. arXiv 页面硬规则：
- 先解析 `<base href>`，再做链接与图片绝对化。
- 保留数学、图表、表格语义节点；仅移除明显噪声和危险标签。

## 标准诊断流程（5步）

1. 复现
- 用固定回归 URL 先复现一次。
- 优先运行 `npm run test:e2e:agent-browser` 与单 URL 回归。

2. 结构判定
- 确认当前页面走的是 X 专项路径还是 arXiv 路径。
- 检查是否误走了 generic/readability。

3. 锚点验证
- X：校验主帖/长文锚点、内嵌帖子锚点、媒体锚点。
- arXiv：校验 `article/.ltx_document/#content`、`ltx_*` 结构和资源根路径。

4. 清洗验证
- 校验 X 白名单输出是否仅保留模板所需标签。
- 校验 arXiv 是否保留表格/公式/图注结构，且链接均绝对化。

5. 导出验证
- 依次验证 print-pdf、image-pdf、epub、long-image。
- EPUB 重点检查 XHTML 合法性与图片降级 warning。

## 症状-根因-修复矩阵

- 详见：`references/pitfall-matrix.md`
- 使用方式：先按“症状”定位，再看“定位信号”，最后执行“修复策略 + 回归断言”。

## 回归操作手册

- 详见：`references/regression-playbook.md`
- 修改 `src/content/*` 或 `src/reader/*` 后必须完整跑一遍。

## Do / Don't 清单

Do：
- 对 X 使用“提取 -> canonical 模型 -> 自有模板渲染”的闭环。
- 对 arXiv 优先做结构保真，再做最小清洗。
- 任何修复都补单测断言，并覆盖至少 1 个真实 URL。
- 失败时显式报错，不输出低质量“看似成功”结果。

Don't：
- 不要把 X 原始复杂 DOM 直接塞进 `contentHtml`。
- 不要把 X 的 `svg/profile_images/emoji` 混入正文媒体。
- 不要在 X 路径下重新启用 Readability 兜底。
- 不要为了“视觉像”而透传第三方翻译扩展的私有 CSS/行内样式。

## 变更前后核对清单（PR Checklist）

- [ ] 改动前后，`/status` 和 `/article` 都仍只走 X 专项管线。
- [ ] `pitfall-matrix` 中对应坑位已更新“定位信号/回归断言”。
- [ ] `npm run test` 通过。
- [ ] `npm run build` 通过。
- [ ] `npm run test:e2e:agent-browser` 通过。
- [ ] 固定 URL 回归通过：
  - `https://x.com/aparnadhinak/status/2026798086291427435`
  - `https://x.com/koylanai/article/2025286163641118915`
  - `https://arxiv.org/html/2602.16819v1`
- [ ] 人工确认：X 无巨型图标、无内嵌重复；arXiv 图片与关键版式可读。

## 代码入口（只引用，不改签名）

- `/Users/siancao/tmp/chrome-content-exporter/src/content/extract-main.ts`
- `/Users/siancao/tmp/chrome-content-exporter/src/content/clean-html.ts`
- `/Users/siancao/tmp/chrome-content-exporter/src/content/x-renderer.ts`
- `/Users/siancao/tmp/chrome-content-exporter/src/reader/reader.css`
