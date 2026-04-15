import DOMPurify from "dompurify";
import { sanitizeCodeStyleValue } from "./code-serialization";
import { renderMathToMarkup } from "./math-renderer";

const STRIP_TAGS = ["script", "style", "noscript", "iframe", "form", "nav", "aside", "footer", "button"];
const STRIP_SELECTORS = [
  ".advertisement",
  ".ads",
  "[id*='comment']",
  "[class*='comment']",
  "[class*='related']",
  "[class*='recommend']",
  "[class*='share']",
  "[aria-label*='share' i]",
  "nav[aria-label*='table of contents' i]",
  "[role='doc-toc']",
  "#TOC",
  ".left-toc",
  ".column-margin",
  ".margin-sidebar",
  "#quarto-margin-sidebar",
  "label.sidenote-number",
  "input.margin-toggle",
  "span.sidenote"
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

function unwrapOptimizedImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!/^\/_next\/image$/i.test(parsed.pathname)) {
      return url;
    }

    const originalUrl = parsed.searchParams.get("url");
    if (!originalUrl) {
      return url;
    }

    return new URL(originalUrl, parsed.origin).toString();
  } catch {
    return url;
  }
}

function scoreSrcsetDescriptor(descriptor: string | undefined): number {
  if (!descriptor) {
    return 1;
  }

  const trimmed = descriptor.trim().toLowerCase();
  if (trimmed.endsWith("w")) {
    const value = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(value) ? value : 1;
  }

  if (trimmed.endsWith("x")) {
    const value = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(value) ? value * 1000 : 1;
  }

  return 1;
}

function parseSrcsetCandidates(srcset: string): Array<{ url: string; score: number }> {
  return srcset
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const parts = entry.split(/\s+/);
      return {
        url: parts[0] ?? "",
        score: scoreSrcsetDescriptor(parts[1])
      };
    })
    .filter((candidate) => Boolean(candidate.url));
}

function resolveImageSource(image: HTMLImageElement, baseUrl: string): string | null {
  const candidates: Array<{ url: string; score: number }> = [];
  const src = image.getAttribute("src");
  const dataSrc = image.getAttribute("data-src");
  const srcset = image.getAttribute("srcset");
  const dataSrcset = image.getAttribute("data-srcset");

  if (src) {
    candidates.push({ url: src, score: 1 });
  }

  if (dataSrc) {
    candidates.push({ url: dataSrc, score: 1.5 });
  }

  if (srcset) {
    candidates.push(...parseSrcsetCandidates(srcset));
  }

  if (dataSrcset) {
    candidates.push(...parseSrcsetCandidates(dataSrcset).map((candidate) => ({
      ...candidate,
      score: candidate.score + 0.5
    })));
  }

  if (candidates.length === 0) {
    return null;
  }

  const preferred = candidates.sort((left, right) => right.score - left.score)[0];
  if (!preferred) {
    return null;
  }

  return unwrapOptimizedImageUrl(absolutize(preferred.url, baseUrl));
}

function normalizeLinksAndImages(root: HTMLElement, baseUrl: string): void {
  for (const anchor of Array.from(root.querySelectorAll("a[href]"))) {
    const href = anchor.getAttribute("href");
    if (!href) {
      continue;
    }

    anchor.setAttribute("href", absolutize(href, baseUrl));
  }

  for (const image of Array.from(root.querySelectorAll("img"))) {
    const normalizedSrc = resolveImageSource(image, baseUrl);
    if (!normalizedSrc) {
      continue;
    }

    image.setAttribute("src", normalizedSrc);
    image.removeAttribute("srcset");
    image.removeAttribute("sizes");
    image.removeAttribute("data-src");
    image.removeAttribute("data-srcset");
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

export type PreCleanStep = "strip-noise" | "strip-openai-noise" | "strip-inline-styles";
export type NormalizationStep = "links-and-images";
export type SanitizerProfile = "default" | "x-v2" | "medium-v1";

export interface PostProcessPolicy {
  preCleanSteps: PreCleanStep[];
  normalizationSteps: NormalizationStep[];
  sanitizerProfile: SanitizerProfile;
}

interface CleanOptions {
  minTextLength?: number;
  policy?: PostProcessPolicy;
}

export const DEFAULT_POST_PROCESS_POLICY: PostProcessPolicy = {
  preCleanSteps: ["strip-noise"],
  normalizationSteps: ["links-and-images"],
  sanitizerProfile: "default"
};

export const X_POST_PROCESS_POLICY: PostProcessPolicy = {
  preCleanSteps: [],
  normalizationSteps: ["links-and-images"],
  sanitizerProfile: "x-v2"
};

export const MEDIUM_POST_PROCESS_POLICY: PostProcessPolicy = {
  preCleanSteps: [],
  normalizationSteps: ["links-and-images"],
  sanitizerProfile: "medium-v1"
};

export const OPENAI_POST_PROCESS_POLICY: PostProcessPolicy = {
  preCleanSteps: ["strip-noise", "strip-openai-noise", "strip-inline-styles"],
  normalizationSteps: ["links-and-images"],
  sanitizerProfile: "default"
};

const MATH_EXPRESSION_PATTERN = /\\\[((?:\\.|[\s\S])*?)\\\]|\\\(((?:\\.|[\s\S])*?)\\\)/g;

function shouldSkipMathRendering(node: Node): boolean {
  const parent = node.parentElement;
  if (!parent) {
    return true;
  }

  return Boolean(parent.closest("pre, code, script, style, textarea, .katex, math"));
}

function buildMathReplacementFragment(doc: Document, sourceText: string): DocumentFragment | null {
  const matches = Array.from(sourceText.matchAll(MATH_EXPRESSION_PATTERN));
  if (matches.length === 0) {
    return null;
  }

  const fragment = doc.createDocumentFragment();
  let cursor = 0;

  for (const match of matches) {
    const matchedText = match[0];
    const start = match.index ?? 0;
    if (start > cursor) {
      fragment.append(doc.createTextNode(sourceText.slice(cursor, start)));
    }

    const expression = (match[1] ?? match[2] ?? "").trim();
    const displayMode = Boolean(match[1]);
    if (!expression) {
      fragment.append(doc.createTextNode(matchedText));
      cursor = start + matchedText.length;
      continue;
    }

    try {
      const wrapper = doc.createElement("span");
      wrapper.className = displayMode ? "ce-math ce-math-display" : "ce-math ce-math-inline";
      wrapper.innerHTML = renderMathToMarkup(expression, {
        displayMode,
        output: "mathml",
        throwOnError: false,
        strict: "ignore"
      });
      wrapper.querySelectorAll("annotation").forEach((node) => node.remove());
      wrapper.querySelectorAll("semantics").forEach((node) => {
        const replacementNodes = Array.from(node.childNodes).filter(
          (child) => !(child instanceof Element && child.tagName.toLowerCase() === "annotation")
        );
        if (replacementNodes.length > 0) {
          node.replaceWith(...replacementNodes);
        }
      });
      wrapper.querySelectorAll("[style]").forEach((node) => node.removeAttribute("style"));
      fragment.append(wrapper);
    } catch {
      fragment.append(doc.createTextNode(matchedText));
    }

    cursor = start + matchedText.length;
  }

  if (cursor < sourceText.length) {
    fragment.append(doc.createTextNode(sourceText.slice(cursor)));
  }

  return fragment;
}

function renderLatexMath(root: HTMLElement): void {
  const candidateParents = [root, ...Array.from(root.querySelectorAll("*"))];
  const textNodes = candidateParents
    .flatMap((element) => Array.from(element.childNodes))
    .filter((node): node is Text => node.nodeType === Node.TEXT_NODE)
    .filter((node) => {
      const text = node.textContent ?? "";
      return text.includes("\\(") || text.includes("\\[");
    })
    .filter((node) => !shouldSkipMathRendering(node));

  for (const node of textNodes) {
    const sourceText = node.textContent ?? "";
    const replacement = buildMathReplacementFragment(root.ownerDocument, sourceText);
    if (!replacement) {
      continue;
    }

    node.replaceWith(replacement);
  }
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

function runPreCleanStep(root: HTMLElement, step: PreCleanStep): void {
  if (step === "strip-noise") {
    stripNoise(root);
    return;
  }

  if (step === "strip-openai-noise") {
    stripOpenAiNoise(root);
    return;
  }

  stripInlineStyles(root);
}

function runNormalizationStep(root: HTMLElement, baseUrl: string, step: NormalizationStep): void {
  if (step === "links-and-images") {
    normalizeLinksAndImages(root, baseUrl);
  }
}

function sanitizeByProfile(rawHtml: string, profile: SanitizerProfile): string {
  if (profile === "x-v2") {
    return sanitizeXTemplateHtml(rawHtml);
  }

  if (profile === "medium-v1") {
    return sanitizeMediumTemplateHtml(rawHtml);
  }

  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: {
      html: true,
      svg: true,
      svgFilters: true,
      mathMl: true
    },
    FORBID_TAGS: ["script", "iframe", "object", "embed"],
    FORBID_ATTR: ["onerror", "onload", "onclick"]
  }) as string;
}

export function cleanAndNormalizeHtml(rawHtml: string, baseUrl: string, options: CleanOptions = {}): CleanedHtml {
  const warnings: string[] = [];
  const minTextLength = options.minTextLength ?? 400;
  const policy = options.policy ?? DEFAULT_POST_PROCESS_POLICY;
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

  for (const step of policy.preCleanSteps) {
    runPreCleanStep(root, step);
  }

  for (const step of policy.normalizationSteps) {
    runNormalizationStep(root, baseUrl, step);
  }

  renderLatexMath(root);

  const sanitized = sanitizeByProfile(root.innerHTML, policy.sanitizerProfile);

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
