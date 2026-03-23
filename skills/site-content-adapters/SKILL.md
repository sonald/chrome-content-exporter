---
name: site-content-adapters
description: 用于诊断、实现与修复站点专用正文提取、清洗、Reader 渲染与导出回归。适用于 X（status/article）、Medium 文章、arXiv HTML，以及后续新增站点适配。触发场景包括布局崩坏、正文误判、翻译层级丢失、代码块/高亮丢失、打印样式浪费空间、导出结构错误等。
allowed-tools:
  - shell
  - agent-browser
---

# site-content-adapters

## 适用范围与非目标

适用范围：
- `x.com` / `twitter.com` 的 `/status/:id`、`/article/:id`。
- `medium.com` 及其子域的公开文章页。
- `arxiv.org/html/*` 页面。
- 后续新增的“值得做站点专用适配”的文章/长文站点。
- 与上述页面相关的提取、清洗、Reader 渲染、打印、导出回归。

非目标：
- 绕过登录、风控或权限限制。
- 展开完整 thread（只保证主帖/主文稳定提取）。
- 处理 `chrome://`、`chrome-extension://`、内置 PDF 阅读器等受限页面。

## 先决定要不要做站点专用适配

满足任一条件，就不要继续往 generic/readability 上打补丁，应该新增或加强站点适配：
- DOM 结构稳定但站点 UI 壳层很重，generic 会混入导航、互动、推荐区。
- 正文存在站点特有语义，比如 X 的 embed/status、Medium 的 figure/code card、arXiv 的公式/表格。
- 需要保留译文层级、代码块、图注、打印版式等站点体验。
- 已经出现“修一个问题又引入另一个问题”，说明当前规则缺少站点边界。

不满足上述条件时，优先修 generic 路径，不要过早建新 adapter。

## 快速决策树（X / Medium / arXiv）

1. 判断 URL：
- 若命中 `x.com|twitter.com` 且路径为 `/status/:id` 或 `/article/:id`：只走 X 专项提取。
- 若命中 `medium.com` 或其子域，且存在公开 `article` 主体：优先走 Medium 专项提取。
- 若命中 `arxiv.org/html/*`：走 arXiv 站点适配与结构化清洗。
- 其他站点：除非用户明确要求新增站点支持，否则不使用本技能。

2. X 页面硬规则：
- 禁止回退到 generic adapter 或 Readability。
- 失败时返回明确错误：
  `该 X 页面当前无法稳定提取正文（可能需要登录或页面结构已变化）。建议使用浏览器原生打印。`

3. Medium 页面硬规则：
- 入口容器固定为 `article`。
- 不依赖匿名类名做最终渲染；输出自有 canonical 模型与 `mdv1-*` 模板。
- 代码块只在明确结构信号存在时识别；不要把普通说明段落误判成代码。
- 译文只保留内容与层级，不透传翻译插件私有样式。

4. arXiv 页面硬规则：
- 先解析 `<base href>`，再做链接与图片绝对化。
- 保留数学、图表、表格语义节点；仅移除明显噪声和危险标签。

## 标准实现模式

新增站点适配时，优先采用下面的闭环：

1. 路由分流
- 在 `extractMainFromDocument` 尽早分流。
- 明确 `extractorId` 与 `layoutHint`，不要让站点特例和 generic 共享模糊分支。

2. canonical 模型
- 只保留读者真正需要的语义块，比如 `heading`、`paragraph`、`quote`、`list`、`code`、`figure`、`link-card`。
- 不要把原站复杂 DOM 直接塞进 `contentHtml`。

3. 自有模板渲染
- 站点专用 renderer 输出稳定类名前缀，例如 X 的 `xv2-*`、Medium 的 `mdv1-*`。
- 模板决定阅读体验，不依赖原站匿名类名。

4. 受限清洗
- allowlist 只为模板服务。
- 样式保留必须是局部的。代码高亮只能留在代码块容器内，不能全局放开 `style`。

5. Reader 与打印
- 页面阅读样式和打印样式分层处理。
- 打印优化只放在 `@media print`。
- 可调配置优先放在 reader 内实时生效，而不是 popup 盲调。

## 标准诊断流程（6步）

1. 复现
- 用固定回归 URL 先复现一次。
- 优先运行 `npm run test:e2e:agent-browser` 与单 URL 回归。

2. 结构判定
- 确认当前页面走的是 X、Medium、arXiv 还是 generic 路径。
- 检查是否误走了 generic/readability。

3. 锚点验证
- X：校验主帖/长文锚点、内嵌帖子锚点、媒体锚点。
- Medium：校验 `article`、标题、副标题、代码块、figure、图注和 link-card 锚点。
- arXiv：校验 `article/.ltx_document/#content`、`ltx_*` 结构和资源根路径。

4. 清洗验证
- 校验 X 白名单输出是否仅保留模板所需标签。
- 校验 Medium 只在代码块中保留安全高亮样式，正文无外溢样式。
- 校验 arXiv 是否保留表格/公式/图注结构，且链接均绝对化。

5. 导出验证
- 依次验证 print-pdf、image-pdf、epub、long-image。
- EPUB 重点检查 XHTML 合法性与图片降级 warning。

6. 回归边界验证
- 为本次修复补一个正向测试和一个负向测试。
- 典型例子：修代码块识别时，同时断言普通段落不会误判成代码；修翻译配对时，同时断言译文不会重复并入正文。

## 经过验证的实践

1. 译文处理
- 保留“译文是哪个语义块的翻译”，不要保留翻译插件自己的 class。
- 优先把译文抽成 `translationText/translationHtml` 挂在标题、段落、引用、图注等语义块上。
- 相邻块配对要保守，既看语言方向，也看长度比例和块类型兼容性。

2. 代码块识别
- 代码块需要结构信号，优先 `pre/code`、显式 language、复制按钮和语言标签组合。
- 不要因为一段话里有反引号、函数名、括号，就把整段说明文字当代码块。
- 修代码块识别时必须补负测，防止“修一个问题引入一片误判”。

3. 代码高亮保留
- 高亮只属于代码块，不属于正文。
- 可以保留 `span/class` 与安全的 `color/font-weight/font-style/text-decoration/background-color`。
- 清洗层只能在代码块容器内保留这些样式，正文和译文继续剥离 `style`。

4. 打印与排版
- 打印边距、打印字号的优化只放在打印态，不要改变屏幕阅读布局。
- 用户可调参数优先放进 reader 页面实时预览，避免 popup 里来回猜。

5. 防回归策略
- 一次修一个根因，但验证要覆盖相邻层：提取、清洗、渲染、打印至少各看一眼。
- 任何站点专用修复都需要一条真实 URL 回归；只过 fixture 不够。

## 症状-根因-修复矩阵

- 详见：`references/pitfall-matrix.md`
- 使用方式：先按“症状”定位，再看“定位信号”，最后执行“修复策略 + 回归断言”。

## 回归操作手册

- 详见：`references/regression-playbook.md`
- 修改 `src/content/*` 或 `src/reader/*` 后必须完整跑一遍。

## Do / Don't 清单

Do：
- 对 X 使用“提取 -> canonical 模型 -> 自有模板渲染”的闭环。
- 对 Medium 使用“`article` -> 轻量 canonical blocks -> `mdv1-*` 模板 -> 受限清洗”的闭环。
- 对 arXiv 优先做结构保真，再做最小清洗。
- 新增站点时先补分流，再写模板，再收紧清洗，不要反过来。
- 任何修复都补单测断言，并覆盖至少 1 个真实 URL。
- 失败时显式报错，不输出低质量“看似成功”结果。

Don't：
- 不要把 X 原始复杂 DOM 直接塞进 `contentHtml`。
- 不要把 Medium 原站匿名类名当成 reader 样式依赖。
- 不要把 X 的 `svg/profile_images/emoji` 混入正文媒体。
- 不要在 X 路径下重新启用 Readability 兜底。
- 不要为了“视觉像”而透传第三方翻译扩展的私有 CSS/行内样式。
- 不要为了保代码高亮而全局放开 `style`。
- 不要把打印优化直接改成屏幕态布局。

## 变更前后核对清单（PR Checklist）

- [ ] 改动前后，X 的 `/status` 和 `/article` 仍只走 X 专项管线。
- [ ] 改动前后，Medium 文章优先走 `medium-v1`，不是 generic/readability。
- [ ] `pitfall-matrix` 中对应坑位已更新“定位信号/回归断言”。
- [ ] `npm run test` 通过。
- [ ] `npm run build` 通过。
- [ ] `npm run test:e2e:agent-browser` 通过。
- [ ] 固定 URL 回归通过：
  - `https://x.com/aparnadhinak/status/2026798086291427435`
  - `https://x.com/koylanai/article/2025286163641118915`
  - `https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9`
  - `https://medium.com/@geronimo7/understanding-nvidias-sana-963d05947028`
  - `https://arxiv.org/html/2602.16819v1`
- [ ] 人工确认：X 无巨型图标、无内嵌重复；Medium 译文/代码块/打印版式正常；arXiv 图片与关键版式可读。

## 代码入口（只引用，不改签名）

- `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
- `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
- `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/x-renderer.ts`
- `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/medium-renderer.ts`
- `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css`
