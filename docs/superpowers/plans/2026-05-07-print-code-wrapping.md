# 打印式 PDF 代码块长行换行 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让打印式 PDF 中的普通、X Article、Medium 代码块长行自动软换行，避免右侧内容被纸面裁切，同时保持屏幕阅读时的横向滚动体验。

**Architecture:** 只在 reader 的 `@media print` 样式层修复，不改提取器、不改导出器状态机。新增一个 Vitest 静态 CSS 回归，先断言 print-safe 规则必须覆盖普通 `pre code`、X 的 `.xv2-code code`、Medium 的 `.mdv1-code code`，再用最小 CSS 改动满足测试。

**Tech Stack:** TypeScript, Vitest, Vite, Chrome extension reader CSS, browser print CSS.

---

## 文件结构

- Create: `src/tests/reader-print-css.test.ts`
  - 责任：读取 `src/reader/reader.css`，验证 `@media print` 中存在完整的代码块打印安全规则。
- Modify: `src/reader/reader.css`
  - 责任：在现有 `@media print` 中增加 print-only 代码块规则，让打印 PDF 软换行且不横向裁切。
- Read-only reference: `docs/superpowers/specs/2026-05-07-print-code-wrapping-design.md`
  - 责任：实现过程中核对目标、非目标、验收标准。

## 范围检查

本计划只覆盖 reader 打印样式和对应回归测试。它不涉及提取器、图片 PDF、长图、EPUB、用户设置或 X 登录态采集，因此不需要拆成多个子项目。

### Task 1: 新增失败的 reader 打印 CSS 回归

**Files:**
- Create: `src/tests/reader-print-css.test.ts`
- Test: `src/tests/reader-print-css.test.ts`

- [ ] **Step 1: 写失败测试**

创建 `src/tests/reader-print-css.test.ts`，内容如下：

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const readerCss = readFileSync(new URL("../reader/reader.css", import.meta.url), "utf8");

function extractPrintMediaBlock(css: string): string {
  const start = css.indexOf("@media print");
  expect(start).toBeGreaterThanOrEqual(0);

  const openBrace = css.indexOf("{", start);
  expect(openBrace).toBeGreaterThan(start);

  let depth = 0;
  for (let index = openBrace; index < css.length; index += 1) {
    const char = css[index];
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBrace + 1, index);
      }
    }
  }

  throw new Error("未找到完整的 @media print 代码块。");
}

describe("reader print CSS", () => {
  const printCss = extractPrintMediaBlock(readerCss);

  it("keeps long code lines visible when printing", () => {
    expect(printCss).toContain(".article pre");
    expect(printCss).toContain(".article pre code");
    expect(printCss).toContain(".article.site-x-v2 .xv2-code");
    expect(printCss).toContain(".article.site-x-v2 .xv2-code code");
    expect(printCss).toContain(".article.site-medium .mdv1-code");
    expect(printCss).toContain(".article.site-medium .mdv1-code code");

    expect(printCss).toContain("white-space: pre-wrap");
    expect(printCss).toContain("overflow: visible");
    expect(printCss).toContain("overflow-wrap: anywhere");
    expect(printCss).toContain("word-break: break-word");
  });

  it("allows long code blocks to continue across printed pages", () => {
    expect(printCss).toContain(".article pre");
    expect(printCss).toContain("break-inside: auto");
    expect(printCss).toContain("page-break-inside: auto");
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
npm run test -- src/tests/reader-print-css.test.ts
```

Expected: FAIL。失败原因应包含缺少 `.article.site-x-v2 .xv2-code code`、`white-space: pre-wrap`、`overflow: visible`、`overflow-wrap: anywhere` 或 `break-inside: auto` 之一。

- [ ] **Step 3: 提交失败测试**

```bash
git add src/tests/reader-print-css.test.ts
git commit -m "test: cover print-safe code block CSS"
```

### Task 2: 实现 print-only 代码块软换行

**Files:**
- Modify: `src/reader/reader.css`
- Test: `src/tests/reader-print-css.test.ts`

- [ ] **Step 1: 修改打印样式**

在 `src/reader/reader.css` 现有 `@media print` 块内，放在 `.article.site-medium .mdv1-root` 规则之后、`.article.site-medium .mdv1-code-block, .article.site-medium .mdv1-link-card` 规则之前，新增以下 CSS：

```css
  .article pre,
  .article pre code,
  .article.site-x-v2 .xv2-code,
  .article.site-x-v2 .xv2-code code,
  .article.site-medium .mdv1-code,
  .article.site-medium .mdv1-code code {
    overflow: visible;
    max-width: 100%;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .article pre,
  .article.site-x-v2 .xv2-code-block,
  .article.site-medium .mdv1-code-block {
    break-inside: auto;
    page-break-inside: auto;
  }
```

- [ ] **Step 2: 运行新增测试确认通过**

Run:

```bash
npm run test -- src/tests/reader-print-css.test.ts
```

Expected: PASS，输出中 `reader-print-css.test.ts` 的 2 个测试通过。

- [ ] **Step 3: 运行相关现有测试**

Run:

```bash
npm run test -- src/tests/clean-html.test.ts src/tests/extract-main.test.ts src/tests/exporter-registry.test.ts
```

Expected: PASS。这个命令确认代码块 HTML 清洗、X/Medium 渲染输出、导出器注册没有被 CSS 回归以外的改动影响。

- [ ] **Step 4: 提交实现**

```bash
git add src/reader/reader.css
git commit -m "fix: wrap long code lines when printing"
```

### Task 3: 全量验证和真实浏览器抽样

**Files:**
- Read: `src/reader/reader.css`
- Read: `docs/superpowers/specs/2026-05-07-print-code-wrapping-design.md`
- No code changes unless verification finds a concrete regression.

- [ ] **Step 1: 运行全量单元测试**

Run:

```bash
npm run test
```

Expected: PASS，全部 Vitest 测试通过。

- [ ] **Step 2: 运行构建冒烟测试**

Run:

```bash
npm run test:build-smoke
```

Expected: PASS，Vite build 成功，`scripts/verify-build.mjs` 确认 reader 页面和 manifest 构建产物存在。

- [ ] **Step 3: 构造本地 print 验证页面**

如果真实 X 登录态不方便复现，先创建一个临时本地 HTML 页面，只用于人工打印抽样。该文件放在 `/private/tmp/chrome-content-exporter-print-code-check.html`，不要提交：

```html
<!doctype html>
<meta charset="utf-8" />
<title>Print code wrapping check</title>
<link rel="stylesheet" href="file:///Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/reader/reader.css" />
<main class="reader-main">
  <article class="article site-x-v2" id="article-content">
    <div class="xv2-root">
      <div class="xv2-code-block">
        <div class="xv2-code-header">markdown</div>
        <pre class="xv2-code"><code>const prompt = "Carefully build the frontend as outlined. As you are building the page, you should regularly refer back to the original image and keep refining every spacing, font, icon, logo, layout, and long instruction until the printed PDF keeps this entire line visible without right-side clipping."; console.log(prompt);</code></pre>
      </div>
    </div>
  </article>
</main>
```

- [ ] **Step 4: 用浏览器生成本地验证 PDF**

Run:

```bash
agent-browser --allow-file-access open file:///private/tmp/chrome-content-exporter-print-code-check.html
agent-browser pdf /private/tmp/chrome-content-exporter-print-code-check.pdf
```

Expected: PDF 生成成功。人工检查 `/private/tmp/chrome-content-exporter-print-code-check.pdf`，长代码行应换行显示，右侧不裁切。

- [ ] **Step 5: 真实站点抽样**

用已加载当前扩展的真实浏览器抽样以下页面：

```text
https://x.com/LLMJunky/article/2049871598883115376
https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
https://www.markdownguide.org/extended-syntax/
```

Expected:

- reader 屏幕模式代码块仍可横向滚动。
- 打印预览或导出的 PDF 中长代码行完整可见。
- 语法高亮、边框、背景仍能正常显示。

- [ ] **Step 6: 提交验证说明**

如果 Task 3 没有代码变更，不创建空提交。在最终回复里列出以下验证结果：

```text
npm run test: PASS
npm run test:build-smoke: PASS
local print PDF check: PASS
real site spot check: PASS 或说明受登录态限制未完成
```

如果 Task 3 发现并修复了具体问题，提交修复：

```bash
git add src/reader/reader.css src/tests/reader-print-css.test.ts
git commit -m "fix: harden printed code block wrapping"
```

## 实现注意事项

- 不要修改 `src/exporters/export-print-pdf.ts`，它继续只调用 `window.print()`。
- 不要修改 X/Medium 提取器，除非验证显示 `contentHtml` 在打印前已经缺内容。
- 不要在屏幕模式下把 `.xv2-code code` 或 `.mdv1-code code` 改成 `pre-wrap`，否则会破坏现有横向滚动体验。
- 不要使用 `word-break: break-all` 作为默认规则；它会让普通英文代码过度断裂。
- 不要提交 `/private/tmp/chrome-content-exporter-print-code-check.html` 或 PDF 验证产物。

## 自检映射

- 目标“打印式 PDF 内容完整可见”：Task 1 和 Task 2 覆盖 CSS 行为，Task 3 覆盖浏览器验证。
- 目标“屏幕阅读体验保持现状”：Task 2 只修改 `@media print`，Task 3 要人工确认屏幕横向滚动不回退。
- 非目标“不改提取器和导出器”：文件结构和实现注意事项明确限制修改范围。
- 验收“X/Medium/generic 代码块同套规则”：Task 1 断言普通、X、Medium 选择器都存在。
