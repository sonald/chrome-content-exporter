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

describe("reader print CSS", () => {
  const printCss = extractPrintMediaBlock(readerCss);

  it("keeps long code lines visible when printing", () => {
    expect(printCss).toContain(".article.site-x-v2 .xv2-code code");
    expect(printCss).toContain(".article.site-x-v2 .xv2-code");
    expect(printCss).toContain(".article.site-medium .mdv1-code code");
    expect(printCss).toContain(".article.site-medium .mdv1-code");
    expect(printCss).toContain(".article pre code");
    expect(printCss).toContain(".article pre");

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
