# 站点提取坑点矩阵

使用方式：按“症状”快速检索，再看“定位信号”，最后执行“修复策略 + 回归断言”。

## X-P01 `/article` 误走通用提取/Readability

- ID: `X-P01`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 打开 URL 并触发扩展提取。
  2. 观察 reader 页面是否混入导航/互动/推荐流。
  3. 检查日志是否出现 generic/readability 分支命中。
- 症状: 页面出现“灾难布局”，正文与 UI 壳层混杂。
- 根因: URL 分流不严，`/article` 落入通用提取链路。
- 定位信号: `extractorId` 非 `x-article-v2`；测试中出现 Readability parse 命中。
- 修复策略: 在 X URL 分流处强制 `/status|/article` 只走 X 专项提取，失败直接报错。
- 回归断言: 单测断言 X article 不调用 Readability；e2e 页面不存在互动栏按钮 DOM。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P02 日期链接误判为引用卡片

- ID: `X-P02`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 提取 X article。
  2. 查看正文中是否出现大量“引用卡片/quote-card”。
  3. 对应节点仅包含日期链接而无 tweet 正文。
- 症状: 出现海量伪引用卡片，正文被打断。
- 根因: 把普通 `/status/:id` 日期链接当作“真实嵌入帖”。
- 定位信号: 卡片无 `tweetText`，仅有日期文本（如 `Dec 30, 2025`）。
- 修复策略: 引用识别增加硬条件：必须有正文文本或媒体；日期模式且无正文直接丢弃。
- 回归断言: 单测给定日期链接 fixture 时不生成 quote/embed block。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P03 同一内嵌帖重复（正文+卡片双份）

- ID: `X-P03`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 提取 X article。
  2. 对比正文段落与内嵌卡片文本。
  3. 观察同一 status 内容是否完整重复出现。
- 症状: 读者看到“上方平铺一份 + 下方内嵌卡片再一份”。
- 根因: 内嵌节点文本在正文扫描阶段未排除，又在 embed 阶段再次插入。
- 定位信号: 相同 status URL 命中两次；同文本 hash 在 block 列表重复。
- 修复策略: 在正文文本提取时排除内嵌候选子树；对 status URL 去重并限制上限。
- 回归断言: 单测同一 status 仅生成一个 `embed-post`，正文不含重复全文。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/x-canonical-model.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P04 `profile_images/emoji/svg` 导致图标巨大

- ID: `X-P04`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 提取 X 页面并滚动正文。
  2. 观察是否有异常巨大的认证徽章/头像/装饰图。
  3. 检查该图片 URL 是否来自 `profile_images` 或 emoji CDN。
- 症状: 小图标被放大成巨型黑块或异常图像。
- 根因: 媒体采集白名单不严格，误把装饰资源当正文媒体。
- 定位信号: `imageUrls` 包含 `profile_images`, `emoji`, `svg` 相关 URL。
- 修复策略: 仅保留媒体白名单（`pbs.twimg.com/media`、视频缩略图）；过滤头像/emoji/svg。
- 回归断言: 单测断言过滤生效；e2e 不再出现巨型图标。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/clean-html.test.ts`

## X-P05 X 延迟渲染导致提取时机过早

- ID: `X-P05`
- 触发URL: `https://x.com/aparnadhinak/status/2026798086291427435`
- 复现步骤:
  1. 在网络慢速下打开 URL。
  2. 页面刚打开立即触发提取。
  3. 观察是否返回“提取不到正文”。
- 症状: 偶发空内容或仅标题。
- 根因: 内容脚本执行早于 X 主内容注入完成。
- 定位信号: 首次查找锚点为空，短暂等待后可命中。
- 修复策略: 加入短窗口重试（轮询锚点），超时再失败。
- 回归断言: 单测模拟延迟 DOM 注入后可成功提取。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P06 longform 锚点缺失且未走会话 fallback

- ID: `X-P06`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 在登录态与未登录态分别提取同一 article。
  2. 观察某一态是否无法命中 `twitterArticleReadView`。
  3. 检查是否执行会话 JSON 或备用锚点解析。
- 症状: article 页面提取直接失败。
- 根因: 仅依赖单一视觉锚点，缺少结构或会话级 fallback。
- 定位信号: 主要锚点为空；备用路径未执行。
- 修复策略: 加入备用锚点与结构化数据提取路径，仍失败则显式报错。
- 回归断言: 单测覆盖主锚点缺失但 fallback 成功场景。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P07 `data-text` 分片拼接错误导致断行拆段

- ID: `X-P07`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 提取含 code/反引号/链接的长段落。
  2. 对比源页面与 reader 文本换行。
  3. 观察是否出现“每个 token 单独成行”或断裂。
- 症状: 原本一段话被切成多行多段。
- 根因: 提取时把 `data-text` 分片用换行拼接或重复拼接。
- 定位信号: 块内 `br` 数异常增多；文本中出现非语义换行。
- 修复策略: 对分片按内联语义连续拼接，仅保留真实 `br`。
- 回归断言: 单测断言 `data-text` 场景 `brCount` 合理，段落连续。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P08 翻译样式丢失

- ID: `X-P08`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 先用翻译扩展翻译页面。
  2. 再触发提取并打开 reader。
  3. 观察译文是否完全丢失或无层级。
- 症状: 只剩原文，或译文与原文无法区分。
- 根因: 仅抽纯文本且不保留语义块，或把沉浸式翻译注入的 wrapper 与短句相邻译文压扁进普通正文。
- 定位信号: canonical block 无 `translationHtml`；短句英中段落未配对；渲染结果无 `.xv2-translation*` 分层类。
- 修复策略: 提取保留内联语义，识别沉浸式翻译 wrapper 与短句相邻译文，并渲染统一翻译块。
- 回归断言: 单测断言出现 `translationHtml`；e2e 可见“原文+译文”层级。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/x-renderer.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css`

## X-P09 翻译文本重复并入正文

- ID: `X-P09`
- 触发URL: `https://x.com/koylanai/article/2025286163641118915`
- 复现步骤:
  1. 翻译后触发提取。
  2. 观察正文顺序中是否先出现译文，再在 translation 块再出现一次。
  3. 对比段落文本 hash 是否重复。
- 症状: 正文冗余，阅读顺序混乱。
- 根因: 译文配对后未从正文主序列排重。
- 定位信号: 同段译文在 main blocks 与 translation 字段同时存在。
- 修复策略: 配对成功后将译文节点标记消费，避免二次入正文。
- 回归断言: 单测断言译文仅出现在 translation 容器一次。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## X-P10 媒体重复（top media 与 embed media 双收）

- ID: `X-P10`
- 触发URL: `https://x.com/aparnadhinak/status/2026798086291427435`
- 复现步骤:
  1. 提取含主帖媒体+内嵌媒体页面。
  2. 观察同一图片是否在正文出现两次。
  3. 检查媒体 URL 去重键。
- 症状: 图片重复展示，导出文件体积膨胀。
- 根因: 主媒体与内嵌媒体采集链路独立，未统一去重。
- 定位信号: identical URL 在 `imageUrls` 中重复。
- 修复策略: 采集后统一按规范化 URL 去重；渲染阶段再做一次防重。
- 回归断言: 单测断言 `imageUrls` 无重复；e2e 页面同图仅出现一次。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/x-renderer.ts`

## X-P11 数学公式被拍扁为裸 TeX 或重复视觉文本

- ID: `X-P11`
- 触发URL: `https://x.com/willccbb/article/2050038277454143918`
- 复现步骤:
  1. 打开含公式的 X article 并触发提取。
  2. 对比源页面公式和 reader / EPUB 输出。
  3. 检查 reader 是否出现 `\nabla_\theta`、`J_{\text{OPD}}` 等裸 TeX，或同一公式视觉文本与 annotation 双份。
- 症状: 源页面公式可读，reader 中变成裸 TeX、重复 token，完全丢失 MathML，或 EPUB 中 `<math>` 缺少 XHTML 所需 namespace。
- 根因: X/Medium inline serializer 对数学 DOM 递归取普通文本；KaTeX/MathJax 的视觉层与 assistive MathML 同时泄漏；sanitizer 或 EPUB serializer 未保留受限 MathML 边界。
- 定位信号: `contentHtml` 无 `.ce-math` 或 `<math>`；`textContent` 中同一 TeX annotation 重复；输出包含 `.katex-html` / `mjx-math`；`OEBPS/chapter.xhtml` 中 `<math>` 无 `xmlns="http://www.w3.org/1998/Math/MathML"`。
- 修复策略: 使用公共 `math-serialization` 模块优先序列化数学节点；X/Medium allowlist 只允许 `.ce-math` 所需 MathML；裸 TeX 只在强数学信号下渲染；EPUB XHTML 序列化时为缺省 `<math>` 补 MathML namespace。
- 回归断言: 单测断言 X article 裸 TeX 输出 `.ce-math-display`；KaTeX/MathJax fixture 不包含 `.katex-html` / `mjx-math` 重复层；代码块和美元金额不误渲染；EPUB `chapter.xhtml` 保留 `<math xmlns="http://www.w3.org/1998/Math/MathML">`。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/math-serialization.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/x-site-extractor.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/medium-site-extractor.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/exporters/export-epub.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/epub.test.ts`

## MED-P01 Medium 文章误走 generic/readability

- ID: `MED-P01`
- 触发URL: `https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9`
- 复现步骤:
  1. 打开公开 Medium 文章。
  2. 触发提取并打开 reader。
  3. 观察是否混入 clap/share/tag/responses/footer。
- 症状: 正文与站点壳层混杂，图文层级不稳定。
- 根因: URL 分流未优先命中 Medium 专项提取。
- 定位信号: `extractorId` 不是 `medium-v1`；输出包含 clap/tag/responses 噪音。
- 修复策略: 在 generic 前命中 Medium `article` 专项路径，并输出自有模板。
- 回归断言: 单测断言 `extractorId=medium-v1`；真实 URL 无互动区噪音。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## MED-P02 译文样式丢失或并回正文

- ID: `MED-P02`
- 触发URL: `https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9`
- 复现步骤:
  1. 先用翻译扩展翻译 Medium 文章。
  2. 触发提取并查看 reader。
  3. 观察标题、段落、引用、图注的译文是否丢失或与正文混排。
- 症状: 译文无层级，或直接变成普通段落。
- 根因: 未把译文挂到语义块上，或相邻块配对过弱/过强。
- 定位信号: canonical block 无 `translationText/translationHtml`；渲染无 `mdv1-translation*`。
- 修复策略: 对标题、段落、引用、图注复用语义配对逻辑，渲染独立 translation block。
- 回归断言: 单测覆盖标题、段落、引用、图注译文配对；真实页层级清晰。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/medium-renderer.ts`

## MED-P03 代码块误判吞掉正文

- ID: `MED-P03`
- 触发URL: `https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9`
- 复现步骤:
  1. 修代码块识别后重新提取文章。
  2. 检查带函数名、反引号、括号的普通说明段落。
  3. 观察是否被渲染成代码卡片。
- 症状: 正文大段说明文字被错误包进代码块。
- 根因: 代码块识别规则放宽过头，只靠文本特征判定。
- 定位信号: 普通 `<p>` 被生成 `kind: "code"`；无 `pre/code` 等结构信号。
- 修复策略: 代码块必须命中明确结构信号；补负测覆盖普通说明段。
- 回归断言: 一条正测验证 `sql`/`pre` 代码块，一条负测验证普通段落仍是 `paragraph`。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`

## MED-P04 代码高亮丢失

- ID: `MED-P04`
- 触发URL: `https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9`
- 复现步骤:
  1. 提取含语法高亮代码块的 Medium 文章。
  2. 检查 reader 中代码是否只剩纯黑白文本。
  3. 对比源页代码块中 `span.hljs-*` 是否存在。
- 症状: 代码块仍在，但高亮全部消失。
- 根因: 提取时只保留纯文本，或清洗时把代码块内安全样式一并剥掉。
- 定位信号: 导出 HTML 无 `hljs-*` 或代码块内无安全 `style`。
- 修复策略: 仅在代码块容器内保留 token span 与安全样式；正文样式继续剥离。
- 回归断言: 单测断言代码块保留 `hljs-*` 与安全颜色；清洗测试断言样式不外溢。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/clean-html.test.ts`

## MED-P05 打印边距过大或配置入口错误

- ID: `MED-P05`
- 触发URL: `https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9`
- 复现步骤:
  1. 打开 reader 并触发打印预览。
  2. 观察首屏有效内容密度。
  3. 尝试调整字号和边距，看是否需要离开 reader 去 popup 盲调。
- 症状: PDF 留白过多，调参反馈慢。
- 根因: 打印 CSS 没做站点优化，或排版设置入口放在 popup 而不是 reader。
- 定位信号: `@page` 过宽；配置不能实时预览。
- 修复策略: 仅在打印态收紧边距；把字号和边距设置放进 reader 实时预览并持久化。
- 回归断言: 真实页打印首屏更紧凑；Reader 内调参可实时生效。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.ts`

## ARX-P01 `<base href>` 与相对资源未绝对化

- ID: `ARX-P01`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 提取 arXiv HTML。
  2. 观察图像、样式资源是否失效。
  3. 检查输出 HTML 中 `src/href` 是否仍为相对路径。
- 症状: 图片丢失、图注只剩空框。
- 根因: 未结合 `<base href>` 做 URL 绝对化。
- 定位信号: `img[src^="../"]` 或 `a[href^="./"]` 存在于输出。
- 修复策略: 清洗阶段统一绝对化链接与图片地址。
- 回归断言: 单测断言 URL 绝对化；e2e 图片可显示。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/clean-html.test.ts`

## ARX-P02 transformed wrapper 导致空白/错位

- ID: `ARX-P02`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 提取后滚动到图表/代码前后。
  2. 观察是否出现大块空白或内容错位。
  3. 检查是否保留 `ltx_transformed_*` 包装层。
- 症状: 页面中间出现异常空白，阅读被截断。
- 根因: transformed wrapper 与 reader 样式冲突。
- 定位信号: 输出 DOM 中存在大段 `ltx_transformed_...` 结构且高度异常。
- 修复策略: 对 transformed wrapper 做扁平化或安全降级转换。
- 回归断言: e2e 截图中该段不再出现异常空白块。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css`

## ARX-P03 表格布局重叠

- ID: `ARX-P03`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 定位含 `ltx_table` 段落。
  2. 提取后观察表头与正文是否重叠。
  3. 检查 `table/tabular` 结构是否被错误改写。
- 症状: 表格文字堆叠、跨列错位。
- 根因: 清洗时破坏 table 语义节点或 reader CSS 未隔离。
- 定位信号: `thead/tbody/tr/td` 缺失或 display 样式异常。
- 修复策略: 保留表格语义标签，Reader 给 table 独立滚动容器与间距。
- 回归断言: 单测保留表格标签；e2e 表格不重叠可读。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css`

## ARX-P04 数学节点清洗过度

- ID: `ARX-P04`
- 触发URL: `https://arxiv.org/html/2506.05614v1`
- 复现步骤:
  1. 提取含公式章节。
  2. 对比原页面公式与 reader 显示。
  3. 检查 `math/MathJax` 节点是否被删。
- 症状: 公式消失或只剩文本碎片。
- 根因: 清洗规则误删数学相关节点/属性。
- 定位信号: 输出 HTML 中数学节点数量骤减。
- 修复策略: 放宽数学节点白名单，保留必要结构属性。
- 回归断言: e2e 公式结构可见，导出后不崩。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/clean-html.test.ts`

## ARX-P05 图表与 caption 断裂

- ID: `ARX-P05`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 提取后定位 figure 区。
  2. 检查图像与 caption 是否分离很远或顺序错。
  3. 查看 `figure/figcaption` 是否被拆分。
- 症状: 图文对应关系混乱。
- 根因: 清洗或重排时未保持 figure 语义组合。
- 定位信号: `figcaption` 脱离最近 `figure`。
- 修复策略: 保持 `figure` 原子性，不拆分内部结构。
- 回归断言: e2e 图表和标题紧邻显示。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`

## ARX-P06 标题层级被压平

- ID: `ARX-P06`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 提取后查看章节导航顺序。
  2. 对比原页面 `h2/h3/h4` 层级。
  3. 检查输出是否全变为同级文本块。
- 症状: 阅读结构紊乱，难以定位章节。
- 根因: 清洗时把标题标签替换为普通段落。
- 定位信号: 输出中标题标签数量显著减少。
- 修复策略: 保留标题层级标签并在 reader 定义层级样式。
- 回归断言: 单测验证 `h1-h4` 保留；e2e 章节顺序正确。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css`

## ARX-P07 EPUB XHTML 不合法

- ID: `ARX-P07`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 提取后执行“离线图文 EPUB”。
  2. 用 Apple Books / 校验器打开。
  3. 观察是否报“tag mismatch / unclosed tag”。
- 症状: EPUB 可打开但顶部报 XML 错误或渲染中断。
- 根因: HTML 片段未做 XHTML 合法化（如 `<br>`、标签闭合）。
- 定位信号: 阅读器报 line/column mismatch。
- 修复策略: EPUB 写入前执行 XHTML 序列化与标签规范化。
- 回归断言: 单测检查关键文件结构；e2e 导出后可正常打开。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/exporters/export-epub.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/epub.test.ts`

## ARX-P08 跨域图片抓取失败未降级 warning

- ID: `ARX-P08`
- 触发URL: `https://arxiv.org/html/2602.16819v1`
- 复现步骤:
  1. 模拟部分图片 fetch 失败。
  2. 导出 EPUB。
  3. 观察是否直接失败或无警告。
- 症状: 本应“部分图片失败可继续”却整体失败。
- 根因: 图片抓取异常被抛出为致命错误。
- 定位信号: 导出结果 `ok:false` 且无友好 warning。
- 修复策略: 捕获图片失败并回退外链，累积 warning 但保持导出成功。
- 回归断言: 单测模拟 fetch fail 后 `ok:true` 且含 warning。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/exporters/export-epub.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/shared/types.ts`

## GEN-P01 加载项目根目录导致 `.ts MIME` 报错

- ID: `GEN-P01`
- 触发URL: `chrome://extensions`
- 复现步骤:
  1. 未构建直接加载项目根目录。
  2. 观察扩展报错信息。
  3. 查看 manifest 指向 `src/*.ts`。
- 症状: `Invalid script mime type` / `Service worker registration failed`。
- 根因: Chrome 仅接受构建后的 JS，不支持直接加载 TS 源码。
- 定位信号: 报错中出现 `src/content/extract-main.ts`、`src/background/service-worker.ts`。
- 修复策略: 仅加载 `dist/`，并在文档中固定加载步骤。
- 回归断言: README 步骤可复现成功加载。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/README.md`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/manifest.json`

## GEN-P02 manifest 权限字段误配

- ID: `GEN-P02`
- 触发URL: `chrome://extensions`
- 复现步骤:
  1. 在 `permissions` 数组误加入 `"permissions"` 字符串。
  2. 重新加载扩展。
  3. 观察 manifest 校验报错。
- 症状: `Permission 'permissions' is unknown.`
- 根因: manifest 键名和值混淆。
- 定位信号: `manifest.json` 的 `permissions` 数组存在非法项。
- 修复策略: 严格校验权限枚举，仅保留合法权限。
- 回归断言: 重新加载无 manifest 权限错误。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/manifest.json`

## GEN-P03 受限页面未提前拦截

- ID: `GEN-P03`
- 触发URL: `chrome://extensions`, `chrome-extension://*`, Chrome 内置 PDF 页面
- 复现步骤:
  1. 在受限页面触发提取。
  2. 观察 SW 与 reader 行为。
  3. 检查是否给出明确错误提示。
- 症状: 提取失败但无明确解释，用户误判为 bug。
- 根因: 没有在入口做页面协议/URL 白名单校验。
- 定位信号: URL 非 `http/https` 仍继续执行提取。
- 修复策略: 提前拦截并返回“该页面不支持提取”。
- 回归断言: 单测/集成测试对受限 URL 返回明确错误。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/background/service-worker.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/popup/popup.ts`

## GEN-P04 test-hook 未命中造成假阳性“提取失败”

- ID: `GEN-P04`
- 触发URL: 任意测试 URL + `__ce_test_hook=1`
- 复现步骤:
  1. 在浏览器中打开带 `__ce_test_hook=1` 的测试 URL。
  2. 观察是否停留在原页面未跳转 reader。
  3. 查看 test hook 参数是否被拦截或遗漏。
- 症状: 自动化报告失败，但手动点击扩展可成功。
- 根因: e2e 触发链路与真实用户链路不一致或 hook 失效。
- 定位信号: 自动化日志无 “trigger extract” 事件。
- 修复策略: 对齐 test-hook 与真实消息协议，失败时输出详细日志。
- 回归断言: 回归脚本稳定触发 reader 跳转。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/extract-main.ts`
