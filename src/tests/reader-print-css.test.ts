import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readerCss = readFileSync(resolve(process.cwd(), "src/reader/reader.css"), "utf8");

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

function extractRuleForSelector(css: string, selector: string): string {
  let ruleStart = 0;
  let depth = 0;

  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    if (char === "{") {
      if (depth === 0) {
        const selectorList = css
          .slice(ruleStart, index)
          .split(",")
          .map((value) => value.trim());

        if (selectorList.includes(selector)) {
          const bodyStart = index + 1;

          for (let bodyIndex = index; bodyIndex < css.length; bodyIndex += 1) {
            const bodyChar = css[bodyIndex];
            if (bodyChar === "{") {
              depth += 1;
            } else if (bodyChar === "}") {
              depth -= 1;
              if (depth === 0) {
                return css.slice(bodyStart, bodyIndex);
              }
            }
          }

          throw new Error(`未找到完整的 ${selector} 代码块。`);
        }
      }

      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        ruleStart = index + 1;
      }
    }
  }

  expect(css).toContain(selector);
  throw new Error(`未找到 ${selector} 代码块。`);
}

describe("reader print CSS", () => {
  const printCss = extractPrintMediaBlock(readerCss);

  it("hides display math scrollbars while retaining horizontal overflow", () => {
    const displayMathRule = extractRuleForSelector(readerCss, ".article .ce-math-display");
    const displayMathScrollbarRule = extractRuleForSelector(readerCss, ".article .ce-math-display::-webkit-scrollbar");

    expect(displayMathRule).toContain("overflow-x: auto");
    expect(displayMathRule).toContain("overflow-y: hidden");
    expect(displayMathRule).toContain("scrollbar-width: none");
    expect(displayMathScrollbarRule).toContain("display: none");
  });

  it("styles generic highlight.js code and immersive translation wrappers", () => {
    const keywordRule = extractRuleForSelector(readerCss, ".article pre .hljs-keyword");
    const translationRule = extractRuleForSelector(readerCss, ".article .immersive-translate-target-translation-block-wrapper");

    expect(keywordRule).toContain("color:");
    expect(translationRule).toContain("border-left:");
    expect(translationRule).toContain("background:");
  });

  it("keeps long code lines visible when printing", () => {
    const codeSelectors = [
      ".article pre",
      ".article pre code",
      ".article.site-x-v2 .xv2-code",
      ".article.site-x-v2 .xv2-code code",
      ".article.site-medium .mdv1-code",
      ".article.site-medium .mdv1-code code"
    ];

    for (const selector of codeSelectors) {
      const codePrintRule = extractRuleForSelector(printCss, selector);

      expect(codePrintRule).toContain("overflow: visible");
      expect(codePrintRule).toContain("white-space: pre-wrap");
      expect(codePrintRule).toContain("overflow-wrap: anywhere");
      expect(codePrintRule).toContain("word-break: break-word");
    }
  });

  it("allows long code blocks to continue across printed pages", () => {
    const codeBlockContainerSelectors = [
      ".article pre",
      ".article.site-x-v2 .xv2-code-block",
      ".article.site-medium .mdv1-code-block"
    ];

    for (const selector of codeBlockContainerSelectors) {
      const codeBlockContainerPrintRule = extractRuleForSelector(printCss, selector);

      expect(codeBlockContainerPrintRule).toContain("break-inside: auto");
      expect(codeBlockContainerPrintRule).toContain("page-break-inside: auto");
    }
  });

  it("prevents printed code block wrappers from clipping wrapped content", () => {
    const codeBlockWrapperSelectors = [
      ".article.site-x-v2 .xv2-code-block",
      ".article.site-medium .mdv1-code-block"
    ];

    for (const selector of codeBlockWrapperSelectors) {
      const codeBlockWrapperPrintRule = extractRuleForSelector(printCss, selector);

      expect(codeBlockWrapperPrintRule).toContain("overflow: visible");
    }
  });
});
