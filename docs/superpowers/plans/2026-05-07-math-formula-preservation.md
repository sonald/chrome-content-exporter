# 数学公式保真提取 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 X 长文、Medium、通用博客、MathJax/KaTeX 页面里的数学公式在提取后以可读 MathML 渲染，而不是变成裸 TeX、重复视觉文本，或被 X/Medium sanitizer 洗掉。

**Architecture:** 新增一个站点无关的 `math-serialization` 模块，统一负责识别 KaTeX、MathJax、原生 MathML 和 LaTeX delimiter 文本，并输出受限 `.ce-math` + MathML 片段。X/Medium inline serializer 先交给该模块处理数学节点，`clean-html` 继续作为最终清洗层，只允许 `.ce-math` 所需的安全 MathML 标签和属性通过。

**Tech Stack:** TypeScript, Vitest, JSDOM, DOMPurify, KaTeX, Chrome extension content extraction pipeline, reader CSS, EPUB XHTML serializer.

---

## 文件结构

- Create: `src/content/math-serialization.ts`
  - 责任：统一识别和渲染数学内容；从 KaTeX/MathJax/MathML/LaTeX 文本中生成安全 `.ce-math` HTML；提供去重文本提取辅助函数。
- Create: `src/tests/math-serialization.test.ts`
  - 责任：覆盖公共数学识别、渲染、去重和负例。
- Modify: `src/content/clean-html.ts`
  - 责任：使用公共数学渲染函数替代本地 delimiter 渲染；给 X/Medium sanitizer 加受限 MathML allowlist；清理数学容器中的危险属性和重复 annotation。
- Modify: `src/content/x-site-extractor.ts`
  - 责任：在 X inline serializer 中优先序列化数学节点，并用去重文本函数计算 `text`。
- Modify: `src/content/medium-site-extractor.ts`
  - 责任：在 Medium inline serializer 中优先序列化数学节点，并用去重文本函数计算 `text`。
- Modify: `src/tests/clean-html.test.ts`
  - 责任：覆盖 X/Medium policy 下公式 MathML 不被洗掉，以及代码块/美元金额不误渲染。
- Modify: `src/tests/extract-main.test.ts`
  - 责任：覆盖 X article 中裸 TeX、KaTeX/MathJax 双层 DOM 被正确提取且不重复。
- Optional Modify: `src/exporters/export-epub.ts`
  - 责任：如果 EPUB XHTML 序列化测试发现 MathML namespace 丢失，再为 `<math>` 补 `xmlns="http://www.w3.org/1998/Math/MathML"`。
- Modify: `skills/site-content-adapters/references/pitfall-matrix.md`
  - 责任：新增数学公式保真坑点，记录定位信号和回归断言。

## 范围检查

本计划只修“公式语义识别、清洗和 Reader/导出可读性”。不引入远程 MathJax runtime，不做 OCR，不绕过 X 登录墙，不把 X 原始复杂 DOM 直接塞进 reader，不为每个站点维护独立数学 parser。X 真实页面仍需要登录态人工回归，但自动测试用最小 fixture 固化根因。

## 根因摘要

- 现有 `clean-html.ts` 只识别文本节点里的 `\(...\)` 和 `\[...\]`，不识别 KaTeX/MathJax DOM。
- X/Medium 专用 sanitizer allowlist 没有 MathML 标签，导致已经渲染出的 `<math>` 会被清洗掉。
- X/Medium inline serializer 对未知元素递归 child nodes，会把 KaTeX 的 `.katex-html`、MathJax 的 CHTML、assistive MathML 和 TeX annotation 混成重复文本。
- Reader 已经有 `.ce-math` CSS，所以主要缺的是提取和清洗层，不是展示层重建。

### Task 1: 新增公共数学序列化失败测试

**Files:**
- Create: `src/tests/math-serialization.test.ts`
- Test: `src/tests/math-serialization.test.ts`

- [ ] **Step 1: 写失败测试**

创建 `src/tests/math-serialization.test.ts`，内容如下：

```ts
import { describe, expect, it } from "vitest";
import {
  renderLatexTextToMathHtml,
  serializeMathElement,
  serializeMathNode,
  textContentWithoutMathDuplicates
} from "../content/math-serialization";

function parseElement(html: string): Element {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const element = doc.body.firstElementChild;
  if (!element) {
    throw new Error("fixture did not produce an element");
  }
  return element;
}

describe("math serialization", () => {
  it("renders inline and display latex delimiters into ce-math MathML", () => {
    const inline = renderLatexTextToMathHtml("Before \\(a^2 + b^2 = c^2\\) after");
    expect(inline).toContain("Before ");
    expect(inline).toContain("ce-math-inline");
    expect(inline).toContain("<math");
    expect(inline).toContain("after");
    expect(inline).not.toContain("\\(a^2 + b^2 = c^2\\)");

    const display = renderLatexTextToMathHtml("\\[\\frac{\\partial L}{\\partial c}=\\frac{1}{a}\\]");
    expect(display).toContain("ce-math-display");
    expect(display).toContain("<mfrac>");
    expect(display).not.toContain("\\frac{\\partial L}{\\partial c}");
  });

  it("serializes katex by using mathml instead of duplicated visual html", () => {
    const element = parseElement(`
      <span class="katex">
        <span class="katex-mathml">
          <math xmlns="http://www.w3.org/1998/Math/MathML">
            <semantics>
              <mrow><msub><mi>D</mi><mi>KL</mi></msub></mrow>
              <annotation encoding="application/x-tex">D_{KL}</annotation>
            </semantics>
          </math>
        </span>
        <span class="katex-html" aria-hidden="true">
          <span>D</span><span>KL</span><span>D_{KL}</span>
        </span>
      </span>
    `);

    const serialized = serializeMathElement(element);
    expect(serialized).not.toBeNull();
    expect(serialized?.html).toContain("ce-math-inline");
    expect(serialized?.html).toContain("<math");
    expect(serialized?.html).toContain("<msub>");
    expect(serialized?.html).not.toContain("katex-html");
    expect(serialized?.text).toBe("D_{KL}");
  });

  it("serializes mathjax data-mathml without recursing into chtml tokens", () => {
    const element = parseElement(`
      <span
        class="MathJax"
        data-mathml="&lt;math xmlns=&quot;http://www.w3.org/1998/Math/MathML&quot;&gt;&lt;mfrac&gt;&lt;mi&gt;a&lt;/mi&gt;&lt;mi&gt;b&lt;/mi&gt;&lt;/mfrac&gt;&lt;/math&gt;"
      >
        <span aria-hidden="true">ab\\frac{a}{b}</span>
      </span>
    `);

    const serialized = serializeMathElement(element);
    expect(serialized).not.toBeNull();
    expect(serialized?.html).toContain("ce-math-inline");
    expect(serialized?.html).toContain("<mfrac>");
    expect(serialized?.html).not.toContain("aria-hidden");
    expect(serialized?.text).toBe("\\frac{a}{b}");
  });

  it("serializes native math elements and removes annotation from output", () => {
    const element = parseElement(`
      <math xmlns="http://www.w3.org/1998/Math/MathML" display="block">
        <semantics>
          <mrow><mi>x</mi><mo>=</mo><mn>1</mn></mrow>
          <annotation encoding="application/x-tex">x=1</annotation>
        </semantics>
      </math>
    `);

    const serialized = serializeMathElement(element);
    expect(serialized).not.toBeNull();
    expect(serialized?.html).toContain("ce-math-display");
    expect(serialized?.html).toContain("<math");
    expect(serialized?.html).not.toContain("<annotation");
    expect(serialized?.text).toBe("x=1");
  });

  it("treats strong standalone x-style tex text as display math", () => {
    const node = document.createTextNode(
      "\\nabla_\\theta J_{\\text{OPD}}(\\theta) = \\mathbb{E}_{x,\\hat{y} \\sim \\pi_\\theta(\\cdot \\mid x)} \\left[\\sum_t \\bigl(\\log \\pi_T(\\hat{y}_t \\mid \\hat{y}_{<t}) - \\log \\pi_\\theta(\\hat{y}_t \\mid \\hat{y}_{<t})\\bigr)\\right]"
    );

    const html = serializeMathNode(node, { allowBareTex: true });
    expect(html).toContain("ce-math-display");
    expect(html).toContain("<math");
    expect(html).not.toContain("\\nabla_\\theta");
  });

  it("does not render code samples, short plain text, or dollar amounts", () => {
    expect(renderLatexTextToMathHtml("Price is $19.99 and path is C:\\\\tmp")).toBe("Price is $19.99 and path is C:\\\\tmp");
    expect(serializeMathNode(document.createTextNode("plain theta text"), { allowBareTex: true })).toBeNull();

    const code = parseElement("<code>literal \\(do_not_render\\)</code>");
    expect(serializeMathElement(code)).toBeNull();
  });

  it("extracts text without duplicated katex or mathjax visual layers", () => {
    const root = parseElement(`
      <p>
        Loss
        <span class="katex">
          <span class="katex-mathml">
            <math><semantics><mrow><mi>L</mi></mrow><annotation encoding="application/x-tex">L</annotation></semantics></math>
          </span>
          <span class="katex-html" aria-hidden="true">LL</span>
        </span>
        improves.
      </p>
    `);

    expect(textContentWithoutMathDuplicates(root)).toBe("Loss L improves.");
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
npm run test -- src/tests/math-serialization.test.ts
```

Expected: FAIL，失败原因是 `src/content/math-serialization.ts` 不存在。

- [ ] **Step 3: 提交失败测试**

```bash
git add src/tests/math-serialization.test.ts
git commit -m "test: cover shared math serialization"
```

### Task 2: 实现公共数学序列化模块

**Files:**
- Create: `src/content/math-serialization.ts`
- Test: `src/tests/math-serialization.test.ts`

- [ ] **Step 1: 创建数学序列化模块**

创建 `src/content/math-serialization.ts`，内容如下：

```ts
import { escapeAttr, escapeHtml, normalizeVisibleText } from "./extract-helpers";
import { renderMathToMarkup } from "./math-renderer";

const LATEX_DELIMITER_PATTERN = /\\\[((?:\\.|[\s\S])*?)\\\]|\\\(((?:\\.|[\s\S])*?)\\\)/g;
const STRONG_TEX_PATTERN = /\\(?:frac|sum|prod|int|nabla|partial|mathbb|mathbf|mathrm|text|left|right|log|theta|pi|hat|tilde|cdot|mid|sim|leq|geq|infty)\b|[_^]\{[^}]+\}|[_^][A-Za-z0-9]|\\[A-Za-z]+/;
const MATH_CONTAINER_SELECTOR = [
  "math",
  ".katex",
  ".MathJax",
  "mjx-container",
  ".math.notranslate",
  "[data-mathml]"
].join(",");
const MATH_SKIP_SELECTOR = "pre, code, script, style, textarea";
const TEX_ANNOTATION_SELECTOR = "annotation[encoding*='tex' i], annotation[encoding='application/x-tex']";

export interface SerializedMath {
  text: string;
  html: string;
  displayMode: boolean;
  tex?: string;
}

export interface SerializeMathNodeOptions {
  allowBareTex?: boolean;
}

function parseHtmlFragment(html: string): HTMLElement {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  return doc.body.firstElementChild as HTMLElement;
}

function stripUnsafeMathMarkup(html: string): string {
  const wrapper = parseHtmlFragment(html);
  wrapper.querySelectorAll("annotation, script, style, svg, canvas, iframe, object, embed").forEach((node) => node.remove());
  wrapper.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "style") {
        node.removeAttribute(attr.name);
      }
    }
  });
  return wrapper.innerHTML;
}

function unwrapSemanticsWithoutAnnotations(root: ParentNode): void {
  root.querySelectorAll("semantics").forEach((node) => {
    const replacementNodes = Array.from(node.childNodes).filter(
      (child) => !(child instanceof Element && child.tagName.toLowerCase() === "annotation")
    );
    if (replacementNodes.length > 0) {
      node.replaceWith(...replacementNodes);
    }
  });
}

function mathMarkupFromTex(expression: string, displayMode: boolean): string | null {
  const trimmed = expression.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const rendered = renderMathToMarkup(trimmed, {
      displayMode,
      output: "mathml",
      throwOnError: false,
      strict: "ignore"
    });
    return stripUnsafeMathMarkup(rendered);
  } catch {
    return null;
  }
}

function extractTexAnnotation(element: Element): string | undefined {
  const annotation = element.querySelector(TEX_ANNOTATION_SELECTOR);
  const text = normalizeVisibleText(annotation?.textContent ?? "");
  return text || undefined;
}

function decodeMathMlAttribute(element: Element): string | null {
  const encoded = element.getAttribute("data-mathml");
  if (!encoded) {
    return null;
  }

  const textarea = document.createElement("textarea");
  textarea.innerHTML = encoded;
  const decoded = textarea.value.trim();
  return decoded ? decoded : null;
}

function findMathElement(element: Element): Element | null {
  if (element.tagName.toLowerCase() === "math") {
    return element;
  }

  const fromData = decodeMathMlAttribute(element);
  if (fromData) {
    const parsed = parseHtmlFragment(fromData);
    return parsed.querySelector("math");
  }

  return element.querySelector("math");
}

function sanitizeMathElement(mathElement: Element): string {
  const clone = mathElement.cloneNode(true) as Element;
  unwrapSemanticsWithoutAnnotations(clone);
  clone.querySelectorAll("annotation").forEach((node) => node.remove());
  clone.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "style") {
        node.removeAttribute(attr.name);
      }
    }
  });
  return clone.outerHTML;
}

function looksLikeMathContainer(element: Element): boolean {
  if (element.closest(MATH_SKIP_SELECTOR)) {
    return false;
  }

  if (element.matches(MATH_CONTAINER_SELECTOR)) {
    return true;
  }

  return Boolean(element.querySelector(MATH_CONTAINER_SELECTOR));
}

function buildMathHtml(mathMarkup: string, displayMode: boolean, tex?: string): string {
  const className = displayMode ? "ce-math ce-math-display" : "ce-math ce-math-inline";
  const texAttr = tex ? ` data-tex="${escapeAttr(tex)}"` : "";
  return `<span class="${className}"${texAttr}>${mathMarkup}</span>`;
}

function inferDisplayMode(element: Element): boolean {
  const displayAttr = element.getAttribute("display") ?? element.querySelector("math")?.getAttribute("display");
  if (displayAttr?.toLowerCase() === "block") {
    return true;
  }

  const tag = element.tagName.toLowerCase();
  if (tag === "div" || tag === "mjx-container") {
    return element.getAttribute("display") === "true" || element.parentElement?.tagName.toLowerCase() === "div";
  }

  return false;
}

function normalizeMathText(element: Element, tex?: string): string {
  if (tex) {
    return normalizeVisibleText(tex);
  }

  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll(".katex-html, [aria-hidden='true'], mjx-assistive-mml, annotation").forEach((node) => node.remove());
  return normalizeVisibleText(clone.textContent ?? "").replace(/\s+/g, " ");
}

export function serializeMathElement(element: Element): SerializedMath | null {
  if (!looksLikeMathContainer(element)) {
    return null;
  }

  const mathElement = findMathElement(element);
  const tex = extractTexAnnotation(element);
  const displayMode = inferDisplayMode(element);

  if (mathElement) {
    const mathMarkup = sanitizeMathElement(mathElement);
    const text = normalizeMathText(element, tex);
    return {
      text,
      html: buildMathHtml(mathMarkup, displayMode, tex),
      displayMode,
      tex
    };
  }

  if (tex) {
    const mathMarkup = mathMarkupFromTex(tex, displayMode);
    if (!mathMarkup) {
      return null;
    }
    return {
      text: tex,
      html: buildMathHtml(mathMarkup, displayMode, tex),
      displayMode,
      tex
    };
  }

  return null;
}

function looksLikeStrongBareTex(text: string): boolean {
  const normalized = normalizeVisibleText(text);
  if (normalized.length < 12) {
    return false;
  }

  return STRONG_TEX_PATTERN.test(normalized);
}

export function renderLatexTextToMathHtml(sourceText: string, options: SerializeMathNodeOptions = {}): string {
  const delimiterMatches = Array.from(sourceText.matchAll(LATEX_DELIMITER_PATTERN));
  if (delimiterMatches.length === 0) {
    if (!options.allowBareTex || !looksLikeStrongBareTex(sourceText)) {
      return escapeHtml(sourceText);
    }

    const mathMarkup = mathMarkupFromTex(sourceText, true);
    return mathMarkup ? buildMathHtml(mathMarkup, true, sourceText.trim()) : escapeHtml(sourceText);
  }

  let cursor = 0;
  let html = "";

  for (const match of delimiterMatches) {
    const matchedText = match[0];
    const start = match.index ?? 0;
    if (start > cursor) {
      html += escapeHtml(sourceText.slice(cursor, start));
    }

    const expression = (match[1] ?? match[2] ?? "").trim();
    const displayMode = Boolean(match[1]);
    const mathMarkup = mathMarkupFromTex(expression, displayMode);
    html += mathMarkup ? buildMathHtml(mathMarkup, displayMode, expression) : escapeHtml(matchedText);
    cursor = start + matchedText.length;
  }

  if (cursor < sourceText.length) {
    html += escapeHtml(sourceText.slice(cursor));
  }

  return html;
}

export function serializeMathNode(node: Node, options: SerializeMathNodeOptions = {}): string | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const sourceText = node.textContent ?? "";
    const rendered = renderLatexTextToMathHtml(sourceText, options);
    return rendered === escapeHtml(sourceText) ? null : rendered;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  return serializeMathElement(node as Element)?.html ?? null;
}

export function renderMathInTextNodes(root: HTMLElement, options: SerializeMathNodeOptions = {}): void {
  const textNodes = [root, ...Array.from(root.querySelectorAll("*"))]
    .flatMap((element) => Array.from(element.childNodes))
    .filter((node): node is Text => node.nodeType === Node.TEXT_NODE)
    .filter((node) => !node.parentElement?.closest(MATH_SKIP_SELECTOR));

  for (const node of textNodes) {
    const html = serializeMathNode(node, options);
    if (!html) {
      continue;
    }

    const fragment = root.ownerDocument.createElement("template");
    fragment.innerHTML = html;
    node.replaceWith(...Array.from(fragment.content.childNodes));
  }
}

export function textContentWithoutMathDuplicates(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const serialized = serializeMathElement(element);
  if (serialized) {
    return serialized.text;
  }

  if (element.matches(".katex-html, [aria-hidden='true'], mjx-assistive-mml, annotation")) {
    return "";
  }

  return normalizeVisibleText(Array.from(element.childNodes).map((child) => textContentWithoutMathDuplicates(child)).join(""));
}
```

- [ ] **Step 2: 运行公共数学测试确认通过**

Run:

```bash
npm run test -- src/tests/math-serialization.test.ts
```

Expected: PASS，`math-serialization.test.ts` 中 7 个测试通过。

- [ ] **Step 3: 提交公共模块**

```bash
git add src/content/math-serialization.ts
git commit -m "feat: add shared math serialization"
```

### Task 3: 让 clean-html 的 X/Medium profile 保留受限 MathML

**Files:**
- Modify: `src/content/clean-html.ts`
- Modify: `src/tests/clean-html.test.ts`
- Test: `src/tests/clean-html.test.ts`

- [ ] **Step 1: 写 clean-html 失败测试**

在 `src/tests/clean-html.test.ts` 的 `enforces x template whitelist for x-v2 extractors` 测试后面新增：

```ts
  it("keeps sanitized mathml for x and medium template policies", () => {
    const rawHtml = `
      <article class="xv2-root" data-source-type="article">
        <p class="xv2-paragraph">Policy \\(\\nabla_\\theta J(\\theta) = 1\\) update.</p>
        <p class="xv2-paragraph">
          <span class="ce-math ce-math-display" data-tex="x=1">
            <math display="block"><mrow><mi>x</mi><mo>=</mo><mn>1</mn></mrow><annotation encoding="application/x-tex">x=1</annotation></math>
          </span>
        </p>
      </article>
    `;

    const xResult = cleanAndNormalizeHtml(rawHtml, "https://x.com/demo/article/1", {
      policy: X_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(xResult.contentHtml).toContain("ce-math-inline");
    expect(xResult.contentHtml).toContain("ce-math-display");
    expect(xResult.contentHtml).toContain("<math");
    expect(xResult.contentHtml).toContain("<mi>x</mi>");
    expect(xResult.contentHtml).not.toContain("<annotation");

    const mediumResult = cleanAndNormalizeHtml(rawHtml.replace(/xv2-/g, "mdv1-"), "https://medium.com/@demo/post", {
      policy: MEDIUM_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(mediumResult.contentHtml).toContain("ce-math-inline");
    expect(mediumResult.contentHtml).toContain("ce-math-display");
    expect(mediumResult.contentHtml).toContain("<math");
    expect(mediumResult.contentHtml).not.toContain("<annotation");
  });

  it("does not render latex delimiters inside code or dollar amounts", () => {
    const rawHtml = `
      <article>
        <p>Price is $19.99 and should stay text.</p>
        <pre><code>literal \\(do_not_render\\)</code></pre>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://example.com/post", {
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("Price is $19.99");
    expect(result.contentHtml).toContain("literal \\(do_not_render\\)");
    expect(result.contentHtml).not.toContain("do_not_render</mi>");
  });
```

- [ ] **Step 2: 运行 clean-html 测试确认失败**

Run:

```bash
npm run test -- src/tests/clean-html.test.ts
```

Expected: FAIL，失败原因应显示 X/Medium policy 下 `<math>` 或 `<mi>` 被 sanitizer 移除。

- [ ] **Step 3: 修改 clean-html 引入公共数学模块**

在 `src/content/clean-html.ts` 顶部替换数学 import：

```ts
import { renderMathInTextNodes } from "./math-serialization";
```

删除本地的 `MATH_EXPRESSION_PATTERN`、`shouldSkipMathRendering`、`buildMathReplacementFragment`、`renderLatexMath` 函数。

在常量区新增：

```ts
const MATHML_ALLOWED_TAGS = [
  "math",
  "mrow",
  "mi",
  "mn",
  "mo",
  "ms",
  "mtext",
  "mspace",
  "msub",
  "msup",
  "msubsup",
  "mfrac",
  "msqrt",
  "mroot",
  "mfenced",
  "mtable",
  "mtr",
  "mtd",
  "munderover",
  "munder",
  "mover",
  "semantics"
];

const MATHML_ALLOWED_ATTRS = [
  "display",
  "xmlns",
  "mathvariant",
  "stretchy",
  "lspace",
  "rspace",
  "maxsize",
  "minsize",
  "data-tex"
];
```

在 `X_ALLOWED_TAGS` 数组中，把末尾的：

```ts
"br"
```

改为：

```ts
"br",
...MATHML_ALLOWED_TAGS
```

在 `MEDIUM_ALLOWED_TAGS` 数组中，把末尾的：

```ts
"br"
```

改为：

```ts
"br",
...MATHML_ALLOWED_TAGS
```

在 `X_ALLOWED_ATTRS` 数组中，把末尾的：

```ts
"data-kind"
```

改为：

```ts
"data-kind",
...MATHML_ALLOWED_ATTRS
```

在 `MEDIUM_ALLOWED_ATTRS` 数组中，把末尾的：

```ts
"data-kind"
```

改为：

```ts
"data-kind",
...MATHML_ALLOWED_ATTRS
```

在 `sanitizeXTemplateHtml()` 和 `sanitizeMediumTemplateHtml()` 的 `root.querySelectorAll<HTMLElement>("[style]")` 后新增：

```ts
  root.querySelectorAll("annotation").forEach((node) => node.remove());
  root.querySelectorAll(".ce-math [style]").forEach((node) => node.removeAttribute("style"));
```

在 `cleanAndNormalizeHtml()` 中替换：

```ts
  renderLatexMath(root);
```

为：

```ts
  renderMathInTextNodes(root);
```

- [ ] **Step 4: 运行 clean-html 测试确认通过**

Run:

```bash
npm run test -- src/tests/clean-html.test.ts
```

Expected: PASS，新增测试和原有测试全部通过。

- [ ] **Step 5: 提交清洗层改造**

```bash
git add src/content/clean-html.ts src/tests/clean-html.test.ts
git commit -m "fix: preserve mathml through template sanitizers"
```

### Task 4: 接入 X article/status inline serializer

**Files:**
- Modify: `src/content/x-site-extractor.ts`
- Modify: `src/tests/extract-main.test.ts`
- Test: `src/tests/extract-main.test.ts`

- [ ] **Step 1: 写 X 提取失败测试**

在 `src/tests/extract-main.test.ts` 的 X article 相关测试后新增：

```ts
  it("renders x article formulas from bare tex without leaking duplicated source text", () => {
    document.title = "X";
    document.body.innerHTML = `
      <main>
        <div data-testid="twitterArticleReadView">
          <div data-testid="User-Name"><span>Will</span><span>@willccbb</span></div>
          <time datetime="2026-05-07T10:00:00.000Z"></time>
          <div data-testid="twitter-article-title">On-Policy Distillation</div>
          <div data-testid="twitterArticleRichTextView">
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">token 反向 KL 散度进行评分：</span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">\\nabla_\\theta J_{\\text{OPD}}(\\theta) = \\mathbb{E}_{x,\\hat{y} \\sim \\pi_\\theta(\\cdot \\mid x)} \\left[\\sum_t \\bigl(\\log \\pi_T(\\hat{y}_t \\mid \\hat{y}_{<t}) - \\log \\pi_\\theta(\\hat{y}_t \\mid \\hat{y}_{<t})\\bigr)\\nabla_\\theta\\log\\pi_\\theta(\\hat{y}_t \\mid \\hat{y}_{<t})\\right]</span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">The advantage at each token is how much the teacher prefers this token relative to the student. This paragraph is intentionally long enough to satisfy extraction minimums and should remain normal prose after the formula.</span>
            </div>
          </div>
        </div>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://x.com/willccbb/article/2050038277454143918");

    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-article-v2");
    expect(result.data?.contentHtml).toContain("ce-math-display");
    expect(result.data?.contentHtml).toContain("<math");
    expect(result.data?.contentHtml).not.toContain("\\nabla_\\theta");
    expect(result.data?.textContent).toContain("nabla");
    expect(result.data?.textContent.match(/J_\\{\\text\\{OPD\\}\\}/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it("serializes x article katex math once instead of visual and annotation layers", () => {
    document.title = "X";
    document.body.innerHTML = `
      <main>
        <div data-testid="twitterArticleReadView">
          <div data-testid="User-Name"><span>Will</span><span>@willccbb</span></div>
          <time datetime="2026-05-07T10:00:00.000Z"></time>
          <div data-testid="twitter-article-title">DRKL</div>
          <div data-testid="twitterArticleRichTextView">
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">
                Target term
                <span class="katex">
                  <span class="katex-mathml">
                    <math><semantics><mrow><msub><mi>T</mi><mi>RKL</mi></msub></mrow><annotation encoding="application/x-tex">T_{RKL}</annotation></semantics></math>
                  </span>
                  <span class="katex-html" aria-hidden="true">TRKLT_{RKL}TRKL</span>
                </span>
                is used in the decomposition.
              </span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">This paragraph adds enough body text so the article extractor succeeds without relying on media. The rendered math should appear only once in the reader HTML.</span>
            </div>
          </div>
        </div>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://x.com/willccbb/article/2050038277454143918");

    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).toContain("ce-math-inline");
    expect(result.data?.contentHtml).toContain("<msub>");
    expect(result.data?.contentHtml).not.toContain("katex-html");
    expect(result.data?.contentHtml.match(/T_\\{RKL\\}/g)?.length ?? 0).toBe(1);
  });
```

- [ ] **Step 2: 运行 X 提取测试确认失败**

Run:

```bash
npm run test -- src/tests/extract-main.test.ts -t "x article"
```

Expected: FAIL。裸 TeX 仍以原文输出，或 KaTeX 视觉层文本重复进入 `contentHtml`。

- [ ] **Step 3: 修改 X serializer**

在 `src/content/x-site-extractor.ts` import 区新增：

```ts
import { serializeMathNode, textContentWithoutMathDuplicates } from "./math-serialization";
```

在 `serializeInlineNode()` 的最开头，保留 text node 分支之前新增：

```ts
  const mathHtml = serializeMathNode(node, { allowBareTex: true });
  if (mathHtml) {
    return mathHtml;
  }
```

把 `extractInlineRichContent()` 中：

```ts
  const text = normalizeVisibleText(node.textContent ?? "");
```

替换为：

```ts
  const text = normalizeVisibleText(textContentWithoutMathDuplicates(node));
```

在 `extractBlockRichContent()` 处理 `[data-text='true']` 的分支中，保留已有 `parts.map((item) => item.html?.trim() || renderPlainInlineHtml(item.text)).join("")` 逻辑；不要在这里再特殊处理数学。

- [ ] **Step 4: 运行 X 提取测试确认通过**

Run:

```bash
npm run test -- src/tests/extract-main.test.ts -t "x article"
```

Expected: PASS，X article 相关测试通过。

- [ ] **Step 5: 提交 X 接入**

```bash
git add src/content/x-site-extractor.ts src/tests/extract-main.test.ts
git commit -m "fix: preserve formulas in x article extraction"
```

### Task 5: 接入 Medium inline serializer

**Files:**
- Modify: `src/content/medium-site-extractor.ts`
- Modify: `src/tests/extract-main.test.ts`
- Test: `src/tests/extract-main.test.ts`

- [ ] **Step 1: 写 Medium 失败测试**

在 `src/tests/extract-main.test.ts` 的 Medium 测试后新增：

```ts
  it("preserves medium mathjax math without duplicated chtml text", () => {
    document.title = "Diffusion Models";
    document.head.innerHTML = `
      <meta property="article:published_time" content="2025-06-15T06:44:34.154Z" />
    `;
    document.body.innerHTML = `
      <article>
        <h1>What are Diffusion Models?</h1>
        <p>
          The loss
          <span class="math notranslate nohighlight">
            <mjx-container class="MathJax" jax="CHTML">
              <mjx-math aria-hidden="true">L_tL_t</mjx-math>
              <mjx-assistive-mml>
                <math xmlns="http://www.w3.org/1998/Math/MathML"><msub><mi>L</mi><mi>t</mi></msub></math>
              </mjx-assistive-mml>
            </mjx-container>
          </span>
          is optimized during training.
        </p>
        <p>${"This Medium fixture includes enough article body text to satisfy extraction minimums while keeping formula serialization focused. ".repeat(8)}</p>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://medium.com/@demo/diffusion-models");

    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("medium-v1");
    expect(result.data?.contentHtml).toContain("ce-math-inline");
    expect(result.data?.contentHtml).toContain("<msub>");
    expect(result.data?.contentHtml).not.toContain("mjx-math");
    expect(result.data?.contentHtml.match(/L_t/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
```

- [ ] **Step 2: 运行 Medium 测试确认失败**

Run:

```bash
npm run test -- src/tests/extract-main.test.ts -t "medium"
```

Expected: FAIL，Medium MathJax fixture 没有输出 `.ce-math-inline` 或出现重复 CHTML 文本。

- [ ] **Step 3: 修改 Medium serializer**

在 `src/content/medium-site-extractor.ts` import 区新增：

```ts
import { serializeMathNode, textContentWithoutMathDuplicates } from "./math-serialization";
```

在 `serializeInlineNode()` 的最开头，保留 text node 分支之前新增：

```ts
  const mathHtml = serializeMathNode(node);
  if (mathHtml) {
    return mathHtml;
  }
```

把 `extractInlineRichContent()` 中：

```ts
  const text = normalizeVisibleText(node.textContent ?? "");
```

替换为：

```ts
  const text = normalizeVisibleText(textContentWithoutMathDuplicates(node));
```

把 `extractBlockRichContent()` 中：

```ts
  const text = normalizeVisibleText(sourceNode.textContent ?? "");
```

替换为：

```ts
  const text = normalizeVisibleText(textContentWithoutMathDuplicates(sourceNode));
```

- [ ] **Step 4: 运行 Medium 测试确认通过**

Run:

```bash
npm run test -- src/tests/extract-main.test.ts -t "medium"
```

Expected: PASS，Medium 相关测试通过。

- [ ] **Step 5: 提交 Medium 接入**

```bash
git add src/content/medium-site-extractor.ts src/tests/extract-main.test.ts
git commit -m "fix: preserve formulas in medium extraction"
```

### Task 6: 补充坑点矩阵和导出边界验证

**Files:**
- Modify: `skills/site-content-adapters/references/pitfall-matrix.md`
- Optional Modify: `src/exporters/export-epub.ts`
- Test: `src/tests/epub.test.ts`

- [ ] **Step 1: 更新坑点矩阵**

在 `skills/site-content-adapters/references/pitfall-matrix.md` 的 X 坑点列表后新增：

```md
## X-P11 数学公式被拍扁为裸 TeX 或重复视觉文本

- ID: `X-P11`
- 触发URL: `https://x.com/willccbb/article/2050038277454143918`
- 复现步骤:
  1. 打开含公式的 X article 并触发提取。
  2. 对比源页面公式和 reader 输出。
  3. 检查 reader 是否出现 `\nabla_\theta`、`J_{\text{OPD}}` 等裸 TeX，或同一公式视觉文本与 annotation 双份。
- 症状: 源页面公式可读，reader 中变成裸 TeX、重复 token，或完全丢失 MathML。
- 根因: X inline serializer 对数学 DOM 递归取普通文本；X sanitizer 未允许受限 MathML；clean-html 只处理 `\(...\)` / `\[...\]` delimiter。
- 定位信号: `contentHtml` 无 `.ce-math` 或 `<math>`；`textContent` 中同一 TeX annotation 重复；X policy 清洗后 `<math>` 消失。
- 修复策略: 使用公共 `math-serialization` 模块优先序列化数学节点；X/Medium allowlist 只允许 `.ce-math` 所需 MathML；裸 TeX 只在强数学信号下渲染。
- 回归断言: 单测断言 X article 裸 TeX 输出 `.ce-math-display`；KaTeX/MathJax fixture 不包含 `.katex-html` / `mjx-math` 重复层；代码块和美元金额不误渲染。
- 关联文件:
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/math-serialization.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/x-site-extractor.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/src/tests/extract-main.test.ts`
```

- [ ] **Step 2: 运行 EPUB 测试确认 MathML XHTML 边界**

Run:

```bash
npm run test -- src/tests/epub.test.ts
```

Expected: PASS。如果 FAIL 且错误指向 `<math>` namespace 或 XHTML 序列化，再执行 Step 3；如果 PASS，跳过 Step 3。

- [ ] **Step 3: 必要时补 EPUB MathML namespace**

如果 Step 2 失败，在 `src/exporters/export-epub.ts` 的 `serializeNodeAsXhtml()` 中，`const attrs = ...` 前新增：

```ts
  const normalizedAttrs =
    tagName === "math" && !element.hasAttribute("xmlns")
      ? [...Array.from(element.attributes), { name: "xmlns", value: "http://www.w3.org/1998/Math/MathML" }]
      : Array.from(element.attributes);
```

然后把：

```ts
  const attrs = Array.from(element.attributes)
```

替换为：

```ts
  const attrs = normalizedAttrs
```

如果 TypeScript 不接受对象字面量作为 `Attr`，改用字符串拼接：

```ts
  const extraMathXmlns = tagName === "math" && !element.hasAttribute("xmlns") ? ' xmlns="http://www.w3.org/1998/Math/MathML"' : "";
  const attrs = `${extraMathXmlns}${Array.from(element.attributes)
    .map((attr) => ` ${attr.name}="${escapeXml(attr.value)}"`)
    .join("")}`;
```

- [ ] **Step 4: 运行相关测试**

Run:

```bash
npm run test -- src/tests/epub.test.ts src/tests/math-serialization.test.ts src/tests/clean-html.test.ts
```

Expected: PASS。

- [ ] **Step 5: 提交文档和导出边界修复**

如果没有修改 `src/exporters/export-epub.ts`：

```bash
git add skills/site-content-adapters/references/pitfall-matrix.md
git commit -m "docs: document formula extraction pitfall"
```

如果修改了 `src/exporters/export-epub.ts`：

```bash
git add skills/site-content-adapters/references/pitfall-matrix.md src/exporters/export-epub.ts src/tests/epub.test.ts
git commit -m "fix: keep mathml valid in epub export"
```

### Task 7: 全量验证和真实页面回归

**Files:**
- Read: `src/content/math-serialization.ts`
- Read: `src/content/clean-html.ts`
- Read: `src/content/x-site-extractor.ts`
- Read: `src/content/medium-site-extractor.ts`
- No code changes unless verification finds a concrete regression.

- [ ] **Step 1: 运行新增和相关单测**

Run:

```bash
npm run test -- src/tests/math-serialization.test.ts src/tests/clean-html.test.ts src/tests/extract-main.test.ts src/tests/epub.test.ts
```

Expected: PASS，数学序列化、清洗、X/Medium 提取和 EPUB 测试全部通过。

- [ ] **Step 2: 运行全量单元测试**

Run:

```bash
npm run test
```

Expected: PASS，全部 Vitest 测试通过。

- [ ] **Step 3: 运行构建冒烟测试**

Run:

```bash
npm run test:build-smoke
```

Expected: PASS，Vite build 成功，`scripts/verify-build.mjs` 确认 reader 页面和 manifest 构建产物存在。

- [ ] **Step 4: 用 agent-browser 抽样公开公式页面**

Run:

```bash
agent-browser --session math-arxiv open https://arxiv.org/html/2602.16819v1
agent-browser --session math-arxiv eval "(()=>({math:document.querySelectorAll('math').length,katex:document.querySelectorAll('.katex').length,mjx:document.querySelectorAll('mjx-container').length,title:document.title}))()"
agent-browser --session math-karpathy open https://karpathy.github.io/2026/02/12/microgpt/
agent-browser --session math-karpathy eval "(()=>({math:document.querySelectorAll('math').length,katex:document.querySelectorAll('.katex').length,mjx:document.querySelectorAll('mjx-container').length,title:document.title}))()"
agent-browser --session math-lilian open https://lilianweng.github.io/posts/2021-07-11-diffusion-models/
agent-browser --session math-lilian eval "(()=>({math:document.querySelectorAll('math').length,katex:document.querySelectorAll('.katex').length,mjx:document.querySelectorAll('mjx-container').length,title:document.title}))()"
```

Expected: 每个页面返回非零 `math`、`katex` 或 `mjx` 计数中的至少一个，用于确认真实页面形态仍与 fixture 覆盖一致。

- [ ] **Step 5: 登录态人工回归 X 目标 URL**

在已登录 X 的浏览器中打开：

```text
https://x.com/willccbb/article/2050038277454143918
```

触发扩展提取后检查 reader：

- 公式位置应显示排版后的数学公式，而不是 `\nabla_\theta` 裸文本。
- 同一公式不应同时出现 Unicode 视觉串和完整 TeX annotation 双份。
- 公式下方英文段落应保持普通段落布局。
- X 页面仍显示 `extractorId` 为 `x-article-v2`，不回退 generic/readability。

- [ ] **Step 6: 最终提交验证收口**

如果 Step 1-5 都通过且还有未提交改动：

```bash
git status --short
git add src/content/math-serialization.ts src/content/clean-html.ts src/content/x-site-extractor.ts src/content/medium-site-extractor.ts src/tests/math-serialization.test.ts src/tests/clean-html.test.ts src/tests/extract-main.test.ts skills/site-content-adapters/references/pitfall-matrix.md
git commit -m "fix: preserve math formulas across extraction"
```

Expected: commit 成功，`git status --short` 只剩用户无关的既有改动或为空。

## 自检

- Spec coverage: 方案覆盖了 X 裸 TeX、KaTeX、MathJax、原生 MathML、X/Medium sanitizer、代码块负例、美元金额负例、EPUB 边界和真实页面回归。
- Placeholder scan: 本计划不包含 `TBD`、`TODO`、`implement later`、`similar to` 这类占位指令；每个代码改动步骤都有明确代码块或精确替换说明。
- Type consistency: 公共接口统一为 `serializeMathElement()`、`serializeMathNode()`、`renderLatexTextToMathHtml()`、`renderMathInTextNodes()`、`textContentWithoutMathDuplicates()`；后续任务引用的名称与 Task 2 定义一致。
