import DOMPurify from "dompurify";
import type { ExtractorId } from "../shared/types";

const STRIP_TAGS = ["script", "style", "noscript", "iframe", "form", "nav", "aside", "footer", "button"];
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
const OPENAI_KEEP_READING_PATTERN = /^keep reading$/i;
const OPENAI_VIEW_ALL_PATTERN = /^view all$/i;
const OPENAI_LISTEN_TO_ARTICLE_PATTERN = /^listen to article$/i;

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
  "style",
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

const MEDIUM_ALLOWED_TAGS = [
  "article",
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
  "figcaption",
  "img",
  "a",
  "time",
  "hr",
  "br"
];

const MEDIUM_ALLOWED_ATTRS = [
  "class",
  "style",
  "href",
  "src",
  "alt",
  "target",
  "rel",
  "datetime",
  "loading",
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

function isOpenAiSite(siteName?: string): boolean {
  const normalized = siteName?.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  return normalized === "openai" || normalized === "openai.com" || normalized.endsWith(".openai.com");
}

function stripInlineStyles(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[style]").forEach((node) => node.removeAttribute("style"));
}

function sanitizeCodeStyleValue(styleValue: string): string {
  const safeRules: string[] = [];

  for (const declaration of styleValue.split(";")) {
    const [rawProperty, ...rawValueParts] = declaration.split(":");
    const property = rawProperty?.trim().toLowerCase();
    const value = rawValueParts.join(":").trim().replace(/\s+/g, " ");
    if (!property || !value) {
      continue;
    }

    const isColorValue = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\)|[a-z]+)$/i.test(value);
    if ((property === "color" || property === "background-color") && isColorValue) {
      safeRules.push(`${property}: ${value}`);
      continue;
    }

    if (property === "font-weight" && /^(normal|bold|[1-9]00)$/i.test(value)) {
      safeRules.push(`${property}: ${value}`);
      continue;
    }

    if (property === "font-style" && /^(normal|italic|oblique)$/i.test(value)) {
      safeRules.push(`${property}: ${value}`);
      continue;
    }

    if (property === "text-decoration" && /^(none|underline|line-through|underline line-through)$/i.test(value)) {
      safeRules.push(`${property}: ${value}`);
    }
  }

  return safeRules.join("; ");
}

function stripOpenAiNoise(root: HTMLElement): void {
  const normalize = (value: string): string => value.replace(/\s+/g, " ").trim();

  for (const heading of Array.from(root.querySelectorAll("h1, h2, h3, h4"))) {
    const headingText = normalize(heading.textContent ?? "");
    if (!OPENAI_KEEP_READING_PATTERN.test(headingText)) {
      continue;
    }

    const container = heading.closest("section, div, article");
    if (container && container !== root) {
      container.remove();
    }
  }

  for (const link of Array.from(root.querySelectorAll("a[href]"))) {
    const label = normalize(link.textContent ?? "");
    if (!OPENAI_VIEW_ALL_PATTERN.test(label)) {
      continue;
    }

    let container: HTMLElement | null = link.closest("div, section, article");
    while (container && container !== root) {
      const relatedLinks = container.querySelectorAll("a[href*='/index/']").length;
      if (relatedLinks >= 2) {
        container.remove();
        break;
      }

      container = container.parentElement;
    }
  }

  for (const node of Array.from(root.querySelectorAll("button, a, span, div, p"))) {
    const text = normalize(node.textContent ?? "");
    if (!OPENAI_LISTEN_TO_ARTICLE_PATTERN.test(text)) {
      continue;
    }

    let container: HTMLElement | null = node.closest("div, section");
    while (container && container !== root) {
      const blockText = normalize(container.textContent ?? "");
      const blockParagraphCount = container.querySelectorAll("p").length;
      if (blockText.length <= 120 && blockParagraphCount === 0) {
        container.remove();
        break;
      }
      container = container.parentElement;
    }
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
  const sanitized = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: X_ALLOWED_TAGS,
    ALLOWED_ATTR: X_ALLOWED_ATTRS,
    FORBID_TAGS: ["script", "iframe", "object", "embed", "svg", "canvas", "video"],
    FORBID_ATTR: ["onerror", "onload", "onclick"]
  }) as string;

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<article>${sanitized}</article>`, "text/html");
  const root = doc.querySelector("article");
  if (!root) {
    return sanitized;
  }

  root.querySelectorAll<HTMLElement>("[style]").forEach((node) => {
    if (!node.closest(".xv2-code")) {
      node.removeAttribute("style");
      return;
    }

    const sanitizedStyle = sanitizeCodeStyleValue(node.getAttribute("style") ?? "");
    if (sanitizedStyle) {
      node.setAttribute("style", sanitizedStyle);
    } else {
      node.removeAttribute("style");
    }
  });

  return root.innerHTML;
}

function sanitizeMediumTemplateHtml(rawHtml: string): string {
  const sanitized = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: MEDIUM_ALLOWED_TAGS,
    ALLOWED_ATTR: MEDIUM_ALLOWED_ATTRS,
    FORBID_TAGS: ["script", "iframe", "object", "embed", "svg", "canvas", "video"],
    FORBID_ATTR: ["onerror", "onload", "onclick"]
  }) as string;

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<article>${sanitized}</article>`, "text/html");
  const root = doc.querySelector("article");
  if (!root) {
    return sanitized;
  }

  root.querySelectorAll<HTMLElement>("[style]").forEach((node) => {
    if (!node.closest(".mdv1-code")) {
      node.removeAttribute("style");
      return;
    }

    const sanitizedStyle = sanitizeCodeStyleValue(node.getAttribute("style") ?? "");
    if (sanitizedStyle) {
      node.setAttribute("style", sanitizedStyle);
    } else {
      node.removeAttribute("style");
    }
  });

  return root.innerHTML;
}

export function cleanAndNormalizeHtml(rawHtml: string, baseUrl: string, options: CleanOptions = {}): CleanedHtml {
  const warnings: string[] = [];
  const minTextLength = options.minTextLength ?? 400;
  const isOpenAi = isOpenAiSite(options.siteName);
  const isXTemplate = options.siteName?.toLowerCase() === "x" &&
    (options.extractorId === "x-status-v2" || options.extractorId === "x-article-v2");
  const isMediumTemplate = options.siteName?.toLowerCase() === "medium" && options.extractorId === "medium-v1";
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

  if (!isXTemplate && !isMediumTemplate) {
    stripNoise(root);
    if (isOpenAi) {
      stripOpenAiNoise(root);
      stripInlineStyles(root);
    }
  }
  normalizeLinksAndImages(root, baseUrl);

  const sanitized = isXTemplate
    ? sanitizeXTemplateHtml(root.innerHTML)
    : isMediumTemplate
      ? sanitizeMediumTemplateHtml(root.innerHTML)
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
