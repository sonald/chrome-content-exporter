import type { LayoutHint } from "../shared/types";
import { MIN_TEXT_LENGTH, normalizeVisibleText, toUnique } from "./extract-helpers";

interface AdapterConfig {
  hostMatch: (hostname: string) => boolean;
  selectors: string[];
  siteName: string;
  layoutHint?: LayoutHint;
  publishedTimeResolver?: (doc: Document, contentElement: Element) => string | undefined;
}

interface SelectorResult {
  element: Element;
  score: number;
  layoutHint?: LayoutHint;
}

export interface AdapterResult {
  contentElement: Element;
  title?: string;
  byline?: string;
  siteName?: string;
  layoutHint?: LayoutHint;
  publishedTime?: string;
  warnings: string[];
}

const ADAPTERS: AdapterConfig[] = [
  {
    hostMatch: (hostname) => hostname === "karpathy.github.io" || hostname === "karpathy.ai" || hostname.endsWith(".karpathy.ai"),
    selectors: ["article.post-content", ".post-content"],
    siteName: "Andrej Karpathy blog",
    publishedTimeResolver: (_doc, contentElement) => {
      const postRoot = contentElement.closest(".post");
      const meta = postRoot?.querySelector(".post-header .meta, header .meta");
      const publishedTime = normalizedText(meta);
      return publishedTime || undefined;
    }
  },
  {
    hostMatch: (hostname) => hostname === "arxiv.org" || hostname.endsWith(".arxiv.org"),
    selectors: [".ltx_page_content", ".ltx_document", "article", "#content", "main"],
    siteName: "arXiv",
    layoutHint: "site-arxiv"
  },
  {
    hostMatch: (hostname) => hostname.includes("substack.com"),
    selectors: [".available-content", "article", "main", "[data-testid='post-content']"],
    siteName: "Substack"
  },
  {
    hostMatch: (hostname) => hostname === "medium.com" || hostname.endsWith(".medium.com"),
    selectors: ["article", "main article", "[data-testid='storyContent']", "[role='main'] article"],
    siteName: "Medium"
  },
  {
    hostMatch: (hostname) => hostname === "openai.com" || hostname.endsWith(".openai.com"),
    selectors: ["main article", "article", "main", "[role='main']"],
    siteName: "OpenAI"
  }
];

const GENERIC_SELECTORS = [
  "article",
  "main",
  "[role='main']",
  ".post-content",
  ".entry-content",
  "[itemprop='articleBody']",
  ".blog-content",
  ".markdown-body",
  ".mdx-content",
  ".prose"
];
const BYLINE_SELECTORS = ["[rel='author']", ".byline", "[itemprop='author']", "a[rel='author']"];
const PREFERRED_CONTENT_SELECTORS = new Set([
  "[itemprop='articleBody']",
  ".blog-content",
  ".markdown-body",
  ".mdx-content",
  ".prose",
  ".post-content",
  ".entry-content",
  "article"
]);
const TRAILING_SECTION_PATTERNS = [
  /^more articles?/i,
  /^related\b/i,
  /^recommended\b/i,
  /^community$/i,
  /^comments?$/i,
  /^discussion$/i
];
const LEADING_UTILITY_PATTERNS = [
  /^back to (articles?|blog)$/i,
  /^upvote\b/i,
  /^share\b/i,
  /^follow\b/i,
  /^update on github$/i,
  /^open in colab$/i
];
const NOISE_CLASS_PATTERN = /(comment|discussion|reply|recommend|related|share|reaction|engagement)/i;

function normalizedText(node: ParentNode | null | undefined): string {
  return normalizeVisibleText(node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function hasMeaningfulHeading(element: Element): boolean {
  return Array.from(element.querySelectorAll("h1, h2, h3"))
    .map((node) => normalizedText(node))
    .some((text) => text.length >= 8);
}

function isSubstantialBlock(element: Element): boolean {
  if (["article", "section", "main", "pre", "figure", "blockquote", "ul", "ol"].includes(element.tagName.toLowerCase())) {
    return true;
  }

  const textLength = normalizedText(element).length;
  if (textLength >= 180) {
    return true;
  }

  return element.querySelectorAll("p, pre, figure, blockquote, ul, ol").length > 0;
}

function scoreElement(element: Element): number {
  const textLength = normalizedText(element).length;
  const paragraphCount = element.querySelectorAll("p").length;
  return textLength + paragraphCount * 80;
}

function scoreDominantCandidate(element: Element, doc: Document): number {
  const textLength = normalizedText(element).length;
  const paragraphCount = element.querySelectorAll("p").length;
  const headingCount = element.querySelectorAll("h1, h2, h3").length;
  const preCount = element.querySelectorAll("pre, code").length;
  const figureCount = element.querySelectorAll("figure, img").length;
  const listCount = element.querySelectorAll("ul, ol, li").length;
  const buttonCount = element.querySelectorAll("button").length;
  const navCount = element.querySelectorAll("nav, aside, form").length;
  const anchorCount = element.querySelectorAll("a[href]").length;
  const noiseCount =
    element.querySelectorAll("[id*='comment'], [class*='comment'], [class*='reply'], [class*='share'], [class*='related']")
      .length;
  const h1 = doc.querySelector("h1");
  const containsPrimaryHeading = Boolean(h1 && (element === h1 || element.contains(h1)));
  const main = doc.querySelector("main");
  const bodyTextLength = Math.max(textLength, normalizedText(doc.body).length);
  const mainTextLength = Math.max(textLength, normalizedText(main).length);
  const savedVsMain = Math.max(0, mainTextLength - textLength);
  let score = textLength;

  score += paragraphCount * 140;
  score += headingCount * 60;
  score += preCount * 180;
  score += figureCount * 80;
  score += listCount * 20;

  if (containsPrimaryHeading) {
    score += 900;
  }

  if (element.tagName.toLowerCase() === "article") {
    score += 250;
  }

  if (element.tagName.toLowerCase() === "main") {
    score -= 250;
  }

  if (savedVsMain >= 600 && textLength / mainTextLength >= 0.72) {
    score += 700;
  }

  if (textLength / bodyTextLength >= 0.55) {
    score += 250;
  }

  score -= buttonCount * 90;
  score -= navCount * 400;
  score -= Math.max(0, anchorCount - paragraphCount * 3) * 18;
  score -= noiseCount * 220;

  if (NOISE_CLASS_PATTERN.test(element.className) || NOISE_CLASS_PATTERN.test(element.id)) {
    score -= 450;
  }

  return score;
}

function findBestBySelectors(root: ParentNode, selectors: string[]): SelectorResult | null {
  const candidates: SelectorResult[] = [];

  for (const selector of selectors) {
    const matched = Array.from(root.querySelectorAll(selector));
    if (matched.length === 0) {
      continue;
    }

    const bestForSelector = matched
      .map((element) => ({ element, score: scoreElement(element) }))
      .sort((left, right) => right.score - left.score)[0];

    if (bestForSelector && bestForSelector.score > 0) {
      candidates.push(bestForSelector);
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ?? null;
}

function matchesBoundaryPattern(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function shouldRemoveLeadingUtilityNode(element: Element): boolean {
  const text = normalizedText(element);
  const headingCount = element.querySelectorAll("h1, h2, h3").length;
  const paragraphCount = element.querySelectorAll("p").length;

  if (!text) {
    return true;
  }

  if (headingCount > 0 || paragraphCount > 0) {
    return false;
  }

  if (matchesBoundaryPattern(text, LEADING_UTILITY_PATTERNS)) {
    return true;
  }

  return text.length <= 160 && (element.querySelectorAll("button, a[href]").length >= 1 || element.className.includes("not-prose"));
}

function trailingBoundaryLabel(element: Element): string | null {
  const heading = Array.from(element.querySelectorAll("h1, h2, h3"))
    .map((node) => normalizedText(node))
    .find(Boolean);

  if (heading && matchesBoundaryPattern(heading, TRAILING_SECTION_PATTERNS)) {
    return heading;
  }

  const ownText = normalizedText(element).slice(0, 80);
  if (ownText && matchesBoundaryPattern(ownText, TRAILING_SECTION_PATTERNS)) {
    return ownText;
  }

  return null;
}

function trimDominantContentElement(element: Element): Element {
  const clone = element.cloneNode(true) as Element;
  const children = Array.from(clone.children);

  for (const child of children) {
    if (shouldRemoveLeadingUtilityNode(child)) {
      child.remove();
      continue;
    }

    if (hasMeaningfulHeading(child) || isSubstantialBlock(child)) {
      break;
    }

    break;
  }

  const trimmedChildren = Array.from(clone.children);
  const trailingBoundaryIndex = trimmedChildren.findIndex((child) => trailingBoundaryLabel(child) !== null);
  if (trailingBoundaryIndex >= 0) {
    trimmedChildren.slice(trailingBoundaryIndex).forEach((child) => child.remove());
  }

  return clone;
}

function findBestGenericCandidate(doc: Document): SelectorResult | null {
  const h1 = doc.querySelector("h1");
  const candidates = toUnique(
    GENERIC_SELECTORS.flatMap((selector) =>
      Array.from(doc.querySelectorAll(selector)).map((element) => ({ element, selector }))
    ),
    ({ element }) => {
      const tag = element.tagName.toLowerCase();
      const className = element.getAttribute("class") ?? "";
      const id = element.getAttribute("id") ?? "";
      return `${tag}|${id}|${className}|${normalizedText(element).slice(0, 120)}`;
    }
  )
    .map(({ element, selector }) => ({
      element,
      selector,
      textLength: normalizedText(element).length
    }))
    .filter((candidate) => candidate.textLength >= MIN_TEXT_LENGTH);

  if (candidates.length === 0) {
    return null;
  }

  const scored = candidates
    .map((candidate) => {
      const trimmed = trimDominantContentElement(candidate.element);
      const trimmedTextLength = normalizedText(trimmed).length;
      const main = doc.querySelector("main");
      const mainTextLength = Math.max(trimmedTextLength, normalizedText(main).length);
      const containsPrimaryHeading = Boolean(h1 && (candidate.element === h1 || candidate.element.contains(h1)));
      const didTrim = trimmed.innerHTML !== candidate.element.innerHTML;
      const isDominant =
        candidate.selector !== "main" &&
        candidate.selector !== "[role='main']" &&
        containsPrimaryHeading &&
        trimmedTextLength >= MIN_TEXT_LENGTH &&
        (didTrim || Math.max(0, mainTextLength - trimmedTextLength) >= 100) &&
        trimmedTextLength / mainTextLength >= 0.72;
      let score = scoreDominantCandidate(trimmed, doc);

      if (PREFERRED_CONTENT_SELECTORS.has(candidate.selector)) {
        score += 350;
      }

      if (isDominant) {
        score += 450;
      }

      return {
        element: isDominant || didTrim ? trimmed : candidate.element,
        score,
        layoutHint: isDominant ? "site-generic-dominant" : undefined
      };
    })
    .sort((left, right) => right.score - left.score);

  return scored[0] ?? null;
}

function findTitle(doc: Document, contentElement: Element): string | undefined {
  const heading = contentElement.querySelector("h1")?.textContent?.trim();
  if (heading) {
    return heading;
  }

  const docHeading = doc.querySelector("h1")?.textContent?.trim();
  if (docHeading) {
    return docHeading;
  }

  const title = doc.title?.trim();
  if (!title) {
    return undefined;
  }

  return title.replace(/\s*[\-|•]\s*[^\-|•]+$/, "").trim();
}

function findByline(doc: Document): string | undefined {
  for (const selector of BYLINE_SELECTORS) {
    const text = doc.querySelector(selector)?.textContent?.trim();
    if (text) {
      return text;
    }
  }

  return undefined;
}

export function extractWithSiteAdapters(doc: Document, url: string): AdapterResult | null {
  const warnings: string[] = [];
  const parsedUrl = new URL(url);
  const adapter = ADAPTERS.find((item) => item.hostMatch(parsedUrl.hostname));

  if (adapter) {
    const matched = findBestBySelectors(doc, adapter.selectors);
    if (matched) {
      return {
        contentElement: matched.element,
        title: findTitle(doc, matched.element),
        byline: findByline(doc),
        siteName: adapter.siteName,
        layoutHint: adapter.layoutHint,
        publishedTime: adapter.publishedTimeResolver?.(doc, matched.element),
        warnings
      };
    }

    warnings.push(`站点适配器未命中，回退到通用提取：${adapter.siteName}`);
  }

  const genericMatched = findBestGenericCandidate(doc);
  if (!genericMatched) {
    return null;
  }

  return {
    contentElement: genericMatched.element,
    title: findTitle(doc, genericMatched.element),
    byline: findByline(doc),
    siteName: parsedUrl.hostname,
    layoutHint: genericMatched.layoutHint,
    warnings
  };
}
