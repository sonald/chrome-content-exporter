import DOMPurify from "dompurify";
import type { ExtractorId } from "../shared/types";

const STRIP_TAGS = ["script", "style", "noscript", "iframe", "form", "nav", "aside", "footer"];
const STRIP_SELECTORS = [
  ".advertisement",
  ".ads",
  "[id*='comment']",
  "[class*='comment']",
  "[class*='related']",
  "[class*='recommend']",
  "[class*='share']",
  "[aria-label*='share' i]"
];

const X_ALLOWED_TAGS = [
  "article",
  "aside",
  "header",
  "section",
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "s",
  "sub",
  "sup",
  "figure",
  "img",
  "a",
  "time",
  "br"
];

const X_ALLOWED_ATTRS = [
  "class",
  "href",
  "src",
  "alt",
  "target",
  "rel",
  "datetime",
  "loading",
  "aria-label",
  "data-source-type",
  "data-kind"
];

function absolutize(url: string, baseUrl: string): string {
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    return url;
  }
}

function normalizeLinksAndImages(root: HTMLElement, baseUrl: string): void {
  for (const anchor of Array.from(root.querySelectorAll("a[href]"))) {
    const href = anchor.getAttribute("href");
    if (!href) {
      continue;
    }

    anchor.setAttribute("href", absolutize(href, baseUrl));
  }

  for (const image of Array.from(root.querySelectorAll("img[src]"))) {
    const src = image.getAttribute("src");
    if (!src) {
      continue;
    }

    image.setAttribute("src", absolutize(src, baseUrl));
  }
}

function collectImageUrls(root: ParentNode): string[] {
  const imageUrls: string[] = [];

  for (const image of Array.from(root.querySelectorAll("img[src]"))) {
    const src = image.getAttribute("src");
    if (!src || imageUrls.includes(src)) {
      continue;
    }

    imageUrls.push(src);
  }

  return imageUrls;
}

function stripNoise(root: HTMLElement): void {
  for (const tag of STRIP_TAGS) {
    root.querySelectorAll(tag).forEach((node) => node.remove());
  }

  for (const selector of STRIP_SELECTORS) {
    root.querySelectorAll(selector).forEach((node) => node.remove());
  }
}

export interface CleanedHtml {
  contentHtml: string;
  textContent: string;
  imageUrls: string[];
  warnings: string[];
}

interface CleanOptions {
  minTextLength?: number;
  siteName?: string;
  extractorId?: ExtractorId;
}

function sanitizeXTemplateHtml(rawHtml: string): string {
  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: X_ALLOWED_TAGS,
    ALLOWED_ATTR: X_ALLOWED_ATTRS,
    FORBID_TAGS: ["script", "iframe", "object", "embed", "svg", "canvas", "video"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "style"]
  }) as string;
}

export function cleanAndNormalizeHtml(rawHtml: string, baseUrl: string, options: CleanOptions = {}): CleanedHtml {
  const warnings: string[] = [];
  const minTextLength = options.minTextLength ?? 400;
  const isXTemplate = options.siteName?.toLowerCase() === "x" &&
    (options.extractorId === "x-status-v2" || options.extractorId === "x-article-v2");
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<article>${rawHtml}</article>`, "text/html");
  const root = doc.querySelector("article");

  if (!root) {
    return {
      contentHtml: "",
      textContent: "",
      imageUrls: [],
      warnings: ["正文容器解析失败"]
    };
  }

  if (!isXTemplate) {
    stripNoise(root);
  }
  normalizeLinksAndImages(root, baseUrl);

  const sanitized = isXTemplate
    ? sanitizeXTemplateHtml(root.innerHTML)
    : (DOMPurify.sanitize(root.innerHTML, {
        USE_PROFILES: {
          html: true,
          svg: true,
          svgFilters: true,
          mathMl: true
        },
        FORBID_TAGS: ["script", "iframe", "object", "embed"],
        FORBID_ATTR: ["onerror", "onload", "onclick"]
      }) as string);

  const safeDoc = parser.parseFromString(`<article>${sanitized}</article>`, "text/html");
  const safeRoot = safeDoc.querySelector("article");
  const textContent = safeDoc.body.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const imageUrls = safeRoot ? collectImageUrls(safeRoot) : [];

  if (textContent.length < minTextLength) {
    warnings.push("提取文本较短，可能不是完整正文。你也可以尝试浏览器原生打印。");
  }

  return {
    contentHtml: sanitized,
    textContent,
    imageUrls,
    warnings
  };
}
