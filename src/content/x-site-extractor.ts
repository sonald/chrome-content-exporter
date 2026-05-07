import type { RawExtractedArticle } from "../shared/types";
import { X_POST_PROCESS_POLICY } from "./clean-html";
import { buildSafeComputedCodeStyle, serializeCodeNode } from "./code-serialization";
import {
  absolutize,
  escapeHtml,
  extractTextWithBreaks,
  normalizeVisibleText,
  summarize,
  toUnique
} from "./extract-helpers";
import type { ExtractionContext, ExtractorArtifact, SiteExtractor } from "./extractor-contracts";
import { serializeMathNode, textContentWithoutMathDuplicates } from "./math-serialization";
import { mergeTranslationPair, pairAdjacentTranslations, type TranslationPairCandidate } from "./translation-pairing";
import type { XCanonicalBlock, XCanonicalDoc, XMediaItem } from "./x-canonical-model";
import { renderXCanonicalDoc } from "./x-renderer";

const X_EXTRACTION_FAILURE_MESSAGE = "该 X 页面当前无法稳定提取正文（可能需要登录或页面结构已变化）。建议使用浏览器原生打印。";
const X_CONTENT_MEDIA_PATTERN = /pbs\.twimg\.com\/(media|ext_tw_video_thumb|amplify_video_thumb)/i;
const X_NON_CONTENT_IMAGE_PATTERN = /pbs\.twimg\.com\/(profile_images|profile_banners)|abs\.twimg\.com\/emoji|twimg\.com\/emoji\/v2\/svg/i;
const X_DATE_LINK_PATTERN = /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},\s+\d{4})$/i;
const X_BARE_TEX_MARKER_PATTERN =
  /\\(?:frac|sum|prod|int|nabla|partial|mathbb|mathbf|mathrm|text|left|right|log|pi|theta|hat|tilde|cdot|mid|sim|leq|geq|infty|bigl|bigr)\b|[_^]\{/g;
const X_ALLOWED_INLINE_TAGS = new Set(["strong", "em", "b", "i", "u", "s", "sub", "sup", "code", "a", "br"]);
const X_MAX_EMBED_POSTS = 8;
const X_CODE_LANGUAGE_TOKENS = new Set([
  "sql",
  "js",
  "javascript",
  "ts",
  "typescript",
  "tsx",
  "jsx",
  "python",
  "py",
  "rust",
  "rs",
  "go",
  "java",
  "kotlin",
  "swift",
  "ruby",
  "rb",
  "php",
  "bash",
  "sh",
  "shell",
  "zsh",
  "html",
  "xml",
  "css",
  "scss",
  "json",
  "yaml",
  "yml",
  "toml",
  "c",
  "cpp",
  "c++",
  "c#"
]);
const IMMERSIVE_TRANSLATION_NODE_SELECTOR = [
  "[data-immersive-translate-translation-element-mark]",
  "[class*='immersive-translate-target-wrapper']",
  "[class*='immersive-translate-target-inner']",
  "[class*='immersive-translate-target-translation-inline-wrapper']"
].join(",");
const IMMERSIVE_TRANSLATION_INNER_SELECTOR = [
  "[class*='immersive-translate-target-inner']",
  "[class*='immersive-translate-target-translation-inline-wrapper']"
].join(",");
const X_EXTRACTION_RETRY_ATTEMPTS = 8;
const X_EXTRACTION_RETRY_DELAY_MS = 500;

interface XStatusMeta {
  handle?: string;
  statusId: string;
}

interface XArticleMeta {
  handle?: string;
  articleId: string;
}

type XResolvedViewKind = "status" | "article";

interface XExtractedRichContent {
  text: string;
  html?: string;
  translationText?: string;
  translationHtml?: string;
}

interface XExtractedCodeContent {
  text: string;
  language?: string;
  html?: string;
}

interface XExtractionModel {
  canonical: XCanonicalDoc;
  viewKind: XResolvedViewKind;
}

type XTranslatableBlock = Extract<XCanonicalBlock, { kind: "heading" | "paragraph" | "quote" }>;

export function isXHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com";
}

export function isXStatusUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isXHost(parsed.hostname) && /^\/[^/]+\/status\/\d+/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isXArticleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isXHost(parsed.hostname) && /^\/[^/]+\/article\/\d+/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function hasXArticleReadView(doc: Document): boolean {
  return Boolean(
    doc.querySelector("[data-testid='twitterArticleReadView']") ||
      doc.querySelector("[data-testid='twitterArticleRichTextView']")
  );
}

function parseXStatusMeta(url: string): XStatusMeta | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
    if (!match) {
      return null;
    }

    return {
      handle: match[1],
      statusId: match[2]
    };
  } catch {
    return null;
  }
}

function parseXArticleMeta(url: string): XArticleMeta | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/([^/]+)\/article\/(\d+)/);
    if (!match) {
      return null;
    }

    return {
      handle: match[1],
      articleId: match[2]
    };
  } catch {
    return null;
  }
}

function resolveXViewKind(doc: Document, url: string): XResolvedViewKind | null {
  if (hasXArticleReadView(doc)) {
    return "article";
  }

  if (isXArticleUrl(url)) {
    return "article";
  }

  const statusMeta = parseXStatusMeta(url);
  if (statusMeta) {
    const article = findExactStatusArticle(doc, statusMeta);
    if (article?.querySelector("[data-testid='tweetText']")) {
      return "status";
    }

    return "status";
  }

  return null;
}

function titleFallbackForX(doc: Document): string {
  return normalizeVisibleText(doc.title.replace(/\s*\/\s*(X|Twitter)\s*$/i, "").replace(/^"(.*)"$/, "$1"));
}

function extractAuthorName(root: ParentNode, fallbackHandle?: string): string {
  const candidates = Array.from(
    root.querySelectorAll("[data-testid='User-Name'] span, [data-testid='User-Name'] div[dir], [data-testid='User-Name'] a")
  )
    .map((node) => normalizeVisibleText(node.textContent ?? ""))
    .filter((text) => text.length > 0)
    .filter((text) => !text.startsWith("@"))
    .filter((text) => text !== "·")
    .filter((text) => !/^\d+[回复转帖喜欢查看万\.]+$/.test(text));

  if (candidates.length > 0) {
    return candidates[0] ?? "X 用户";
  }

  return fallbackHandle ? `@${fallbackHandle}` : "X 用户";
}

function extractAvatarUrl(root: ParentNode, baseUrl: string): string | undefined {
  return Array.from(root.querySelectorAll("img[src]"))
    .map((img) => absolutize(img.getAttribute("src") ?? "", baseUrl))
    .find((src) => /pbs\.twimg\.com\/profile_images/i.test(src));
}

function extractPublishedTime(root: ParentNode): string | undefined {
  return root.querySelector("time[datetime]")?.getAttribute("datetime") ?? undefined;
}

function isXContentMediaUrl(src: string): boolean {
  return X_CONTENT_MEDIA_PATTERN.test(src);
}

function isXNonContentImageUrl(src: string): boolean {
  return X_NON_CONTENT_IMAGE_PATTERN.test(src);
}

function extractMediaItems(root: ParentNode, baseUrl: string): XMediaItem[] {
  const items: XMediaItem[] = [];

  for (const node of Array.from(root.querySelectorAll("img[src], video[poster]"))) {
    const isVideo = node.tagName.toLowerCase() === "video";
    const raw = isVideo
      ? (node as HTMLVideoElement).getAttribute("poster") ?? ""
      : (node as HTMLImageElement).getAttribute("src") ?? "";
    if (!raw) {
      continue;
    }

    const src = absolutize(raw, baseUrl);
    if (!isXContentMediaUrl(src) || isXNonContentImageUrl(src)) {
      continue;
    }

    const linkHref = node.closest("a[href]")?.getAttribute("href");
    items.push({
      type: isVideo ? "video-poster" : "image",
      src,
      alt: !isVideo ? (node as HTMLImageElement).getAttribute("alt") ?? undefined : "视频封面",
      href: linkHref ? absolutize(linkHref, baseUrl) : undefined
    });
  }

  return toUnique(items, (item) => item.src);
}

function renderPlainInlineHtml(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br />");
}

function isBoldFontWeight(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  if (normalized === "bold") {
    return true;
  }

  const parsed = Number.parseInt(normalized, 10);
  return Number.isFinite(parsed) && parsed >= 600;
}

function getInlineSemanticWrappers(element: Element): Array<"strong" | "em"> {
  const wrappers: Array<"strong" | "em"> = [];
  const computed = getComputedStyle(element);
  const parentComputed = element.parentElement ? getComputedStyle(element.parentElement) : null;
  const tag = element.tagName.toLowerCase();
  const className = element.getAttribute("class") ?? "";

  const currentWeight = computed.fontWeight ?? "";
  const parentWeight = parentComputed?.fontWeight ?? "";
  const hasBoldClassHint = /(^|[\s_-])(translation-emphasis|font-bold|fw-bold|semibold|bold)([\s_-]|$)/i.test(className);
  if (tag !== "strong" && tag !== "b" && ((isBoldFontWeight(currentWeight) && !isBoldFontWeight(parentWeight)) || hasBoldClassHint)) {
    wrappers.push("strong");
  }

  const currentStyle = computed.fontStyle?.trim().toLowerCase() ?? "";
  const parentStyle = parentComputed?.fontStyle?.trim().toLowerCase() ?? "";
  if (tag !== "em" && tag !== "i" && (currentStyle === "italic" || currentStyle === "oblique") && currentStyle !== parentStyle) {
    wrappers.push("em");
  }

  return wrappers;
}

function wrapInlineSemanticHtml(html: string, element: Element): string {
  const wrappers = getInlineSemanticWrappers(element);
  if (wrappers.length === 0) {
    return html;
  }

  return wrappers.reduceRight((acc, tag) => `<${tag}>${acc}</${tag}>`, html);
}

function shouldAllowBareTexInXText(node: Text): boolean {
  const text = normalizeVisibleText(node.textContent ?? "");
  if (text.length < 24) {
    return false;
  }

  const parentText = normalizeVisibleText(node.parentElement?.textContent ?? "");
  if (parentText !== text) {
    return false;
  }

  const blockText = normalizeVisibleText(node.parentElement?.closest("[data-block='true']")?.textContent ?? "");
  if (blockText && blockText !== text) {
    return false;
  }

  X_BARE_TEX_MARKER_PATTERN.lastIndex = 0;
  const markerCount = Array.from(text.matchAll(X_BARE_TEX_MARKER_PATTERN)).length;
  return markerCount >= 2 || (/\\nabla\b/.test(text) && /\\(?:mathbb|sum)\b/.test(text));
}

function serializeInlineNode(node: Node, baseUrl: string): string {
  const mathHtml =
    node.nodeType === Node.TEXT_NODE
      ? serializeMathNode(node, { allowBareTex: shouldAllowBareTexInXText(node as Text) })
      : serializeMathNode(node);
  if (mathHtml) {
    return mathHtml;
  }

  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "");
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  const children = Array.from(element.childNodes).map((child) => serializeInlineNode(child, baseUrl)).join("");

  if (tag === "br") {
    return "<br />";
  }

  if (!X_ALLOWED_INLINE_TAGS.has(tag)) {
    return wrapInlineSemanticHtml(children, element);
  }

  if (tag === "a") {
    const href = element.getAttribute("href");
    if (!href) {
      return wrapInlineSemanticHtml(children, element);
    }

    return wrapInlineSemanticHtml(
      `<a href="${escapeHtml(absolutize(href, baseUrl))}" target="_blank" rel="noopener noreferrer nofollow">${children}</a>`,
      element
    );
  }

  return wrapInlineSemanticHtml(`<${tag}>${children}</${tag}>`, element);
}

function extractInlineRichContent(node: Element, baseUrl: string): { text: string; html?: string } {
  const text = normalizeVisibleText(textContentWithoutMathDuplicates(node));
  if (!text) {
    return { text: "" };
  }

  const serializedChildren = Array.from(node.childNodes).map((child) => serializeInlineNode(child, baseUrl)).join("").trim();
  const html = wrapInlineSemanticHtml(serializedChildren, node);
  if (!html || !/<[a-z][^>]*>/i.test(html)) {
    return { text };
  }

  return { text, html };
}

function getTopLevelImmersiveTranslationNodes(root: Element): Element[] {
  return Array.from(root.querySelectorAll(IMMERSIVE_TRANSLATION_NODE_SELECTOR)).filter(
    (node) => !node.parentElement?.closest(IMMERSIVE_TRANSLATION_NODE_SELECTOR)
  );
}

function removeImmersiveTranslationNodes(root: Element): void {
  root.querySelectorAll(IMMERSIVE_TRANSLATION_NODE_SELECTOR).forEach((node) => node.remove());
}

function extractImmersiveTranslationContent(
  node: Element,
  baseUrl: string
): Pick<XExtractedRichContent, "translationText" | "translationHtml"> {
  const wrappers = getTopLevelImmersiveTranslationNodes(node);
  if (wrappers.length === 0) {
    return {};
  }

  const parts = wrappers.flatMap((wrapper) => {
    const innerNodes = Array.from(wrapper.querySelectorAll(IMMERSIVE_TRANSLATION_INNER_SELECTOR)).filter(
      (candidate) => !candidate.parentElement?.closest(IMMERSIVE_TRANSLATION_INNER_SELECTOR)
    );
    const sources = innerNodes.length > 0 ? innerNodes : [wrapper];

    return sources
      .map((source) => extractInlineRichContent(source, baseUrl))
      .filter((part) => part.text.length > 0);
  });

  if (parts.length === 0) {
    return {};
  }

  const translationText = normalizeVisibleText(parts.map((part) => part.text).join("\n"));
  if (!translationText) {
    return {};
  }

  const translationHtml = parts.some((part) => Boolean(part.html))
    ? parts.map((part) => part.html?.trim() || renderPlainInlineHtml(part.text)).join("<br />")
    : undefined;

  return {
    translationText,
    translationHtml
  };
}

function looksLikeCodeText(text: string): boolean {
  const normalized = normalizeVisibleText(text);
  if (!normalized) {
    return false;
  }

  return (
    /(CREATE|SELECT|INSERT|UPDATE|DELETE|ALTER|WHERE|FROM|PRIMARY KEY|FOREIGN KEY)\b/i.test(normalized) ||
    /\b(const|let|var|function|class|return|import|export|def|from|fn|pub|impl)\b/.test(normalized) ||
    /[{}();<>]/.test(normalized) ||
    /=>|::|:=/.test(normalized)
  );
}

function looksLikeCodeLanguageToken(text: string): boolean {
  const normalized = normalizeVisibleText(text).toLowerCase();
  return normalized.length > 0 && normalized.length <= 12 && X_CODE_LANGUAGE_TOKENS.has(normalized);
}

function splitMergedCodeLanguage(text: string): XExtractedCodeContent | null {
  const match = text.match(
    /^([A-Za-z][A-Za-z0-9#+.-]{0,11})(?=(?:CREATE|SELECT|INSERT|UPDATE|DELETE|ALTER|WITH|const|let|var|function|class|def|from|import|export|fn|pub|impl)\b)/
  );
  if (!match) {
    return null;
  }

  const language = match[1]?.toLowerCase();
  if (!language || !looksLikeCodeLanguageToken(language)) {
    return null;
  }

  const body = text.slice(match[0].length).trimStart();
  if (!looksLikeCodeText(body)) {
    return null;
  }

  return {
    text: body,
    language
  };
}

function isLikelyDateLabel(text: string): boolean {
  return X_DATE_LINK_PATTERN.test(normalizeVisibleText(text).replace(/\s+/g, " "));
}

function hasCodeBlockSignals(blockNode: Element): boolean {
  const className = blockNode.getAttribute("class") ?? "";
  if (className.includes("longform-code-block") || blockNode.querySelector("pre, code")) {
    return true;
  }

  if (
    blockNode.hasAttribute("data-language") ||
    blockNode.hasAttribute("data-lang") ||
    Array.from(blockNode.classList).some((name) => /(?:lang|language)-[a-z0-9#+.-]+/i.test(name))
  ) {
    return true;
  }

  const segments = Array.from(blockNode.querySelectorAll("[data-text='true']"))
    .map((node) => normalizeVisibleText(node.textContent ?? ""))
    .filter(Boolean);
  if (segments.length < 2 || !looksLikeCodeLanguageToken(segments[0] ?? "")) {
    return false;
  }

  const body = segments.slice(1).join("\n").trim();
  if (!looksLikeCodeText(body)) {
    return false;
  }

  return Boolean(blockNode.querySelector("button, [role='button'], [aria-label*='copy' i], [aria-label*='复制']"));
}

function extractBlockRichContent(blockNode: Element, baseUrl: string): XExtractedRichContent {
  const translation = extractImmersiveTranslationContent(blockNode, baseUrl);
  const sourceNode = translation.translationText ? (blockNode.cloneNode(true) as Element) : blockNode;
  if (sourceNode !== blockNode) {
    removeImmersiveTranslationNodes(sourceNode);
  }

  const textNodes = Array.from(sourceNode.querySelectorAll("[data-text='true']"));
  if (textNodes.length > 0) {
    const parts = textNodes
      .map((item) => extractInlineRichContent(item as Element, baseUrl))
      .filter((item) => item.text.length > 0);

    if (parts.length > 0) {
      const text = normalizeVisibleText(parts.map((item) => item.text).join(""));
      const hasHtml = parts.some((item) => Boolean(item.html));
      const html = hasHtml
        ? parts.map((item) => item.html?.trim() || renderPlainInlineHtml(item.text)).join("")
        : undefined;

      return {
        text,
        html,
        ...translation
      };
    }
  }

  return {
    ...extractInlineRichContent(sourceNode, baseUrl),
    ...translation
  };
}

function extractCodeBlockContent(blockNode: Element): XExtractedCodeContent {
  const clone = blockNode.cloneNode(true) as HTMLElement;
  removeImmersiveTranslationNodes(clone);
  clone.querySelectorAll("button, [role='button'], svg").forEach((node) => node.remove());

  const attrLanguage =
    clone.getAttribute("data-language") ||
    clone.getAttribute("data-lang") ||
    Array.from(clone.classList)
      .map((className) => className.match(/(?:lang|language)-([a-z0-9#+.-]+)/i)?.[1])
      .find(Boolean);

  const codeElement = clone.querySelector("pre code, pre, code");
  if (codeElement) {
    const html = Array.from(codeElement.childNodes).map((child) => serializeCodeNode(child)).join("").trim();
    return {
      text: normalizeVisibleText(codeElement.textContent ?? ""),
      language: attrLanguage?.toLowerCase(),
      html: html || undefined
    };
  }

  const segments = Array.from(clone.querySelectorAll("[data-text='true']"))
    .map((node) => normalizeVisibleText(node.textContent ?? ""))
    .filter(Boolean);

  const dedupedSegments = segments.filter((segment, index) => segments.indexOf(segment) === index);
  const candidateLanguage = attrLanguage?.toLowerCase() || dedupedSegments[0]?.toLowerCase();

  if (dedupedSegments.length >= 2 && candidateLanguage && looksLikeCodeLanguageToken(candidateLanguage)) {
    const bodySegments =
      attrLanguage && candidateLanguage !== dedupedSegments[0]?.toLowerCase() ? dedupedSegments : dedupedSegments.slice(1);
    const body = bodySegments.join("\n").trim();
    if (looksLikeCodeText(body)) {
      return {
        text: body,
        language: candidateLanguage
      };
    }
  }

  const flattened = normalizeVisibleText(clone.textContent ?? "");
  const merged = splitMergedCodeLanguage(flattened);
  if (merged) {
    return merged;
  }

  return {
    text: flattened
  };
}

function extractQuoteCards(
  root: ParentNode,
  baseUrl: string,
  seenHrefs: Set<string>,
  ownStatusId?: string
): XCanonicalBlock[] {
  const cards: XCanonicalBlock[] = [];

  for (const anchor of Array.from(root.querySelectorAll("a[href*='/status/']"))) {
    const href = anchor.getAttribute("href") ?? "";
    const match = href.match(/\/([^/]+)\/status\/(\d+)/);
    if (!match) {
      continue;
    }

    const absoluteHref = absolutize(href, baseUrl);
    if (seenHrefs.has(absoluteHref)) {
      continue;
    }

    if (ownStatusId && match[2] === ownStatusId) {
      continue;
    }

    const container = anchor.closest("article, [data-testid='tweet'], [role='link']") ?? anchor.parentElement ?? anchor;
    const hasCardSignals =
      Boolean(container.querySelector("time")) ||
      Boolean(container.querySelector("[data-testid='tweetText']")) ||
      Boolean(container.querySelector("img[src*='pbs.twimg.com/media']"));

    if (!hasCardSignals) {
      continue;
    }

    const tweetTextNode = container.querySelector("[data-testid='tweetText']");
    const tweetText = tweetTextNode ? normalizeVisibleText(tweetTextNode.textContent ?? "") : "";
    const linkTitle = normalizeVisibleText(anchor.textContent ?? "");
    if (!tweetText && isLikelyDateLabel(linkTitle)) {
      continue;
    }

    const allText = normalizeVisibleText(container.textContent ?? "");
    if (!allText) {
      continue;
    }

    const image = Array.from(container.querySelectorAll("img[src]"))
      .map((img) => absolutize(img.getAttribute("src") ?? "", baseUrl))
      .find((src) => isXContentMediaUrl(src) && !isXNonContentImageUrl(src));

    const title = linkTitle || summarize(allText.split("\n")[0] ?? allText, 120);

    const card: XCanonicalBlock = {
      kind: "quote-card",
      href: absoluteHref,
      title,
      text: summarize(allText, 220),
      authorHandle: match[1],
      imageUrl: image
    };

    seenHrefs.add(absoluteHref);
    cards.push(card);
    if (cards.length >= 6) {
      break;
    }
  }

  return cards;
}

function extractFallbackStatusText(article: Element): string {
  const cloned = article.cloneNode(true) as HTMLElement;
  const noiseSelectors = [
    "button",
    "[role='button']",
    "[data-testid='caret']",
    "[data-testid='toolBar']",
    "[aria-label*='回复']",
    "[aria-label*='转帖']",
    "[aria-label*='喜欢']",
    "[aria-label*='分享']",
    "[aria-label*='Reply' i]",
    "[aria-label*='Retweet' i]",
    "[aria-label*='Like' i]",
    "[aria-label*='Share' i]"
  ];

  for (const selector of noiseSelectors) {
    cloned.querySelectorAll(selector).forEach((node) => node.remove());
  }

  return normalizeVisibleText(cloned.textContent ?? "");
}

function buildStatusBlocks(article: Element, baseUrl: string, statusId: string): XCanonicalBlock[] {
  const blocks: XCanonicalBlock[] = [];
  const seenQuoteHrefs = new Set<string>();

  const tweetTextNode = article.querySelector("[data-testid='tweetText']");
  const richTweet = tweetTextNode ? extractBlockRichContent(tweetTextNode, baseUrl) : null;
  const text = richTweet?.text
    ? richTweet.text
    : normalizeVisibleText(Array.from(article.querySelectorAll("div[lang], span[lang]")).map((node) => node.textContent ?? "").join("\n")) ||
      extractFallbackStatusText(article);

  if (text) {
    blocks.push({
      kind: "paragraph",
      text,
      html: richTweet?.html,
      translationText: richTweet?.translationText,
      translationHtml: richTweet?.translationHtml
    });
  }

  const mediaItems = extractMediaItems(article, baseUrl);
  if (mediaItems.length > 0) {
    blocks.push({
      kind: "media",
      items: mediaItems
    });
  }

  blocks.push(...extractQuoteCards(article, baseUrl, seenQuoteHrefs, statusId));

  return blocks;
}

function findExactStatusArticle(doc: Document, meta: XStatusMeta): Element | null {
  const candidates = Array.from(doc.querySelectorAll("article[data-testid='tweet'], article"));
  if (candidates.length === 0) {
    return null;
  }

  const exact = candidates.find((article) => {
    const links = Array.from(article.querySelectorAll("a[href*='/status/']"));
    return links.some((link) => {
      const href = link.getAttribute("href") ?? "";
      const match = href.match(/\/([^/]+)\/status\/(\d+)/);
      if (!match) {
        return false;
      }

      const handleOk = !meta.handle || meta.handle.toLowerCase() === match[1].toLowerCase();
      return handleOk && meta.statusId === match[2];
    });
  });

  if (exact) {
    return exact;
  }

  return candidates.find((item) => item.querySelector("[data-testid='tweetText']")) ?? null;
}

function extractXStatusV2(doc: Document, url: string): XCanonicalDoc | null {
  const meta = parseXStatusMeta(url);
  if (!meta) {
    return null;
  }

  const article = findExactStatusArticle(doc, meta);
  if (!article) {
    return null;
  }

  const blocks = buildStatusBlocks(article, url, meta.statusId);
  const textOnly = normalizeVisibleText(
    blocks
      .filter((block) => block.kind === "paragraph" || block.kind === "quote")
      .map((block) => block.text)
      .join("\n\n")
  );

  const hasMedia = blocks.some((block) => block.kind === "media" && block.items.length > 0);
  if (textOnly.length < 20 && !hasMedia) {
    return null;
  }

  const fallbackTitle = titleFallbackForX(doc) || "X 帖子";
  const title = textOnly ? summarize(textOnly, 88) : fallbackTitle;

  return {
    sourceType: "status",
    sourceUrl: url,
    title,
    siteName: "X",
    author: {
      name: extractAuthorName(article, meta.handle),
      handle: meta.handle,
      avatarUrl: extractAvatarUrl(article, url),
      verified: Boolean(article.querySelector("[data-testid='icon-verified']")),
      publishedTime: extractPublishedTime(article)
    },
    excerpt: textOnly ? summarize(textOnly, 180) : undefined,
    blocks,
    warnings: ["已使用 X 帖子专用提取逻辑（v2）。"]
  };
}

function detectBlockKind(blockNode: Element): "heading-1" | "heading-2" | "heading-3" | "quote" | "code" | "ul-item" | "ol-item" | "paragraph" {
  const className = blockNode.getAttribute("class") ?? "";

  if (className.includes("longform-header-one")) {
    return "heading-1";
  }

  if (className.includes("longform-header-two")) {
    return "heading-2";
  }

  if (className.includes("longform-header-three")) {
    return "heading-3";
  }

  if (className.includes("longform-blockquote")) {
    return "quote";
  }

  if (className.includes("longform-code-block") || hasCodeBlockSignals(blockNode)) {
    return "code";
  }

  if (className.includes("longform-unordered-list-item")) {
    return "ul-item";
  }

  if (className.includes("longform-ordered-list-item")) {
    return "ol-item";
  }

  return "paragraph";
}

function isEmbeddedTweetRoot(node: Element): boolean {
  return node.getAttribute("data-testid") === "tweet" && ["article", "div"].includes(node.tagName.toLowerCase());
}

function extractEmbedPostBlock(
  tweetRoot: Element,
  baseUrl: string,
  seenStatusHrefs: Set<string>
): Extract<XCanonicalBlock, { kind: "embed-post" }> | null {
  const statusAnchor = Array.from(tweetRoot.querySelectorAll("a[href*='/status/']")).find((anchor) =>
    /\/[^/]+\/status\/\d+/.test(anchor.getAttribute("href") ?? "")
  );
  if (!statusAnchor) {
    return null;
  }

  const href = absolutize(statusAnchor.getAttribute("href") ?? "", baseUrl);
  if (seenStatusHrefs.has(href)) {
    return null;
  }

  const match = href.match(/\/([^/]+)\/status\/(\d+)/);
  if (!match) {
    return null;
  }

  const tweetTextNode = tweetRoot.querySelector("[data-testid='tweetText']");
  const richText = tweetTextNode ? extractInlineRichContent(tweetTextNode, baseUrl) : null;
  const mediaItems = extractMediaItems(tweetRoot, baseUrl);
  const linkLabel = normalizeVisibleText(statusAnchor.textContent ?? "");

  if (!richText?.text && isLikelyDateLabel(linkLabel)) {
    return null;
  }

  if ((richText?.text.length ?? 0) < 25 && mediaItems.length === 0) {
    return null;
  }

  seenStatusHrefs.add(href);

  return {
    kind: "embed-post",
    href,
    authorName: extractAuthorName(tweetRoot, match[1]),
    authorHandle: match[1],
    publishedTime: extractPublishedTime(tweetRoot),
    text: richText?.text,
    html: richText?.html,
    mediaItems: mediaItems.length > 0 ? mediaItems : undefined
  };
}

function isXTranslatableBlock(block: XCanonicalBlock): block is XTranslatableBlock {
  return block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote";
}

function normalizeComparableText(text: string): string {
  return normalizeVisibleText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff]+/g, " ");
}

function getStatusHrefsFromHtml(html?: string): string[] {
  if (!html) {
    return [];
  }

  const hrefs: string[] = [];
  const pattern = /href="([^"]*\/status\/\d+[^"]*)"/gi;
  let match = pattern.exec(html);
  while (match) {
    const href = match[1];
    if (href) {
      hrefs.push(href);
    }
    match = pattern.exec(html);
  }

  return hrefs;
}

function likelyDuplicateText(textA: string, textB?: string): boolean {
  const a = normalizeComparableText(textA);
  const b = normalizeComparableText(textB ?? "");

  if (!a || !b) {
    return false;
  }

  const needle = b.slice(0, Math.min(72, b.length));
  if (needle.length >= 24 && a.includes(needle)) {
    return true;
  }

  const reverseNeedle = a.slice(0, Math.min(72, a.length));
  return reverseNeedle.length >= 24 && b.includes(reverseNeedle);
}

function removeDuplicateEmbedRepresentations(blocks: XCanonicalBlock[]): XCanonicalBlock[] {
  const embedBlocks = blocks
    .map((block, index) => ({ block, index }))
    .filter((entry): entry is { block: Extract<XCanonicalBlock, { kind: "embed-post" }>; index: number } => entry.block.kind === "embed-post");

  if (embedBlocks.length === 0) {
    return blocks;
  }

  const embedIndices = embedBlocks.map((entry) => entry.index);
  const isNearEmbed = (index: number): boolean => embedIndices.some((embedIndex) => Math.abs(embedIndex - index) <= 2);
  const allEmbedMedia = new Set(embedBlocks.flatMap((entry) => (entry.block.mediaItems ?? []).map((item) => item.src)));

  return blocks
    .map((block, index) => ({ block, index }))
    .filter((entry) => {
      const { block, index } = entry;

      if (isXTranslatableBlock(block)) {
        const blockText = normalizeVisibleText(block.text);
        if (blockText.length < 24) {
          return true;
        }

        const statusHrefs = getStatusHrefsFromHtml(block.html);
        const duplicateByEmbed = embedBlocks.some(({ block: embed }) => {
          const hrefMatch = statusHrefs.some((href) => href.includes(embed.href) || embed.href.includes(href));
          const textMatch = likelyDuplicateText(blockText, embed.text);
          const authorHit =
            Boolean(embed.authorHandle) &&
            normalizeComparableText(blockText).includes(normalizeComparableText(embed.authorHandle ?? "").replace(/^@/, ""));

          if (hrefMatch && (textMatch || authorHit || blockText.length > 140)) {
            return true;
          }

          if (isNearEmbed(index) && textMatch && blockText.length >= 80) {
            return true;
          }

          return isNearEmbed(index) && textMatch && authorHit;
        });

        if (duplicateByEmbed) {
          return false;
        }
      }

      if (block.kind === "media") {
        const mediaSrcs = block.items.map((item) => item.src);
        const allFromEmbed = mediaSrcs.length > 0 && mediaSrcs.every((src) => allEmbedMedia.has(src));
        if (allFromEmbed && isNearEmbed(index)) {
          return false;
        }
      }

      return true;
    })
    .map((entry) => entry.block);
}

function extractXArticleBodyBlocks(richRoot: Element, baseUrl: string): XCanonicalBlock[] {
  const blocks: XCanonicalBlock[] = [];
  const seenEmbedHrefs = new Set<string>();
  let pendingList: { ordered: boolean; items: string[] } | null = null;
  let embedCount = 0;

  const flushPendingList = (): void => {
    if (!pendingList || pendingList.items.length === 0) {
      pendingList = null;
      return;
    }

    blocks.push({
      kind: "list",
      ordered: pendingList.ordered,
      items: [...pendingList.items]
    });
    pendingList = null;
  };

  const units = Array.from(richRoot.querySelectorAll("[data-block='true'], article[data-testid='tweet'], div[data-testid='tweet']"));
  for (const unit of units) {
    if (isEmbeddedTweetRoot(unit)) {
      flushPendingList();

      if (embedCount >= X_MAX_EMBED_POSTS) {
        continue;
      }

      const embed = extractEmbedPostBlock(unit, baseUrl, seenEmbedHrefs);
      if (embed) {
        blocks.push(embed);
        embedCount += 1;
      }
      continue;
    }

    if (!unit.matches("[data-block='true']") || unit.closest("[data-testid='tweet']")) {
      continue;
    }

    const kind = detectBlockKind(unit);
    const rich = extractBlockRichContent(unit, baseUrl);
    const text = rich.text;

    if (kind === "ul-item" || kind === "ol-item") {
      const ordered = kind === "ol-item";
      if (!pendingList || pendingList.ordered !== ordered) {
        flushPendingList();
        pendingList = { ordered, items: [] };
      }

      if (text) {
        pendingList.items.push(text);
      }
    } else {
      flushPendingList();

      if (text) {
        if (kind === "heading-1" || kind === "heading-2" || kind === "heading-3") {
          blocks.push({
            kind: "heading",
            level: kind === "heading-1" ? 1 : kind === "heading-2" ? 2 : 3,
            text,
            html: rich.html,
            translationText: rich.translationText,
            translationHtml: rich.translationHtml
          });
        } else if (kind === "quote") {
          blocks.push({
            kind: "quote",
            text,
            html: rich.html,
            translationText: rich.translationText,
            translationHtml: rich.translationHtml
          });
        } else if (kind === "code") {
          const code = extractCodeBlockContent(unit);
          blocks.push({
            kind: "code",
            text: code.text,
            language: code.language,
            html: code.html
          });
        } else {
          blocks.push({
            kind: "paragraph",
            text,
            html: rich.html,
            translationText: rich.translationText,
            translationHtml: rich.translationHtml
          });
        }
      }
    }

    const mediaItems = extractMediaItems(unit, baseUrl);
    if (mediaItems.length > 0) {
      blocks.push({ kind: "media", items: mediaItems });
    }
  }

  flushPendingList();

  return pairAdjacentTranslations(removeDuplicateEmbedRepresentations(blocks), {
    isTranslatable: isXTranslatableBlock as (block: XCanonicalBlock) => block is XCanonicalBlock & TranslationPairCandidate,
    mergePair: (current, next) => mergeTranslationPair(current, next) as XCanonicalBlock
  });
}

function findPrimaryXConversationArticle(doc: Document, meta?: XArticleMeta | null): Element | null {
  const candidates = Array.from(doc.querySelectorAll("article[data-testid='tweet'], article"));
  if (candidates.length === 0) {
    return null;
  }

  if (meta?.articleId) {
    const byArticleLink = candidates.find((article) =>
      Array.from(article.querySelectorAll("a[href]")).some((link) => {
        const href = link.getAttribute("href") ?? "";
        return href.includes(`/${meta.handle ?? ""}/article/${meta.articleId}`) || href.includes(`/article/${meta.articleId}`);
      })
    );
    if (byArticleLink) {
      return byArticleLink;
    }
  }

  return candidates.find((article) => article.querySelector("[data-testid='User-Name']")) ?? candidates[0] ?? null;
}

function extractXArticleFromConversationFallback(doc: Document, url: string, meta?: XArticleMeta | null): XCanonicalDoc | null {
  const article = findPrimaryXConversationArticle(doc, meta);
  if (!article) {
    return null;
  }

  const blocks = buildStatusBlocks(article, url, "");
  const textOnly = normalizeVisibleText(
    blocks
      .filter((block) => block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote" || block.kind === "code")
      .map((block) => block.text)
      .join("\n\n")
  );
  const hasMedia = blocks.some((block) => block.kind === "media" && block.items.length > 0);

  if (textOnly.length < 120 && !hasMedia) {
    return null;
  }

  return {
    sourceType: "article",
    sourceUrl: url,
    title: titleFallbackForX(doc) || "X 长文",
    siteName: "X",
    author: {
      name: extractAuthorName(article, meta?.handle),
      handle: meta?.handle,
      avatarUrl: extractAvatarUrl(article, url),
      verified: Boolean(article.querySelector("[data-testid='icon-verified']")),
      publishedTime: extractPublishedTime(article)
    },
    excerpt: summarize(textOnly, 220),
    blocks,
    warnings: ["X 长文页面未命中 longform 节点，已使用会话视图回退提取（v2）。"]
  };
}

function extractXArticleV2(doc: Document, url: string): XCanonicalDoc | null {
  const meta = parseXArticleMeta(url);
  const readRoot = doc.querySelector("[data-testid='twitterArticleReadView']");
  const richRoot =
    readRoot?.querySelector("[data-testid='twitterArticleRichTextView']") ??
    doc.querySelector("[data-testid='twitterArticleRichTextView']");
  if (!richRoot) {
    return extractXArticleFromConversationFallback(doc, url, meta);
  }

  if (normalizeVisibleText(richRoot.textContent ?? "").length < 120) {
    return null;
  }

  const titleNode = readRoot?.querySelector("[data-testid='twitter-article-title'], h1, h2") ??
    doc.querySelector("[data-testid='twitter-article-title'], h1, h2");
  const title = (titleNode ? extractBlockRichContent(titleNode, url).text : "") || titleFallbackForX(doc) || "X 长文";

  const headerScope = readRoot?.querySelector("[data-testid='UserAvatar-Container']")?.closest("div") ?? readRoot ?? doc;
  const blocks = extractXArticleBodyBlocks(richRoot, url);

  const topMediaItems = extractMediaItems(readRoot ?? richRoot, url);
  if (topMediaItems.length > 0) {
    const already = new Set<string>();
    for (const block of blocks) {
      if (block.kind === "media") {
        for (const item of block.items) {
          already.add(item.src);
        }
      }

      if (block.kind === "embed-post" && block.mediaItems) {
        for (const item of block.mediaItems) {
          already.add(item.src);
        }
      }
    }

    const uniqueTopMedia = topMediaItems.filter((item) => !already.has(item.src));
    if (uniqueTopMedia.length > 0) {
      blocks.unshift({
        kind: "media",
        items: uniqueTopMedia
      });
    }
  }

  const textOnly = normalizeVisibleText(
    blocks
      .filter((block) => block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote" || block.kind === "code")
      .map((block) => block.text)
      .join("\n\n")
  );

  const hasMedia = blocks.some((block) => block.kind === "media" && block.items.length > 0);
  if (textOnly.length < 120 && !hasMedia) {
    return null;
  }

  return {
    sourceType: "article",
    sourceUrl: url,
    title,
    siteName: "X",
    author: {
      name: extractAuthorName(headerScope, meta?.handle),
      handle: meta?.handle,
      avatarUrl: extractAvatarUrl(headerScope, url),
      verified: Boolean(headerScope.querySelector("[data-testid='icon-verified']")),
      publishedTime: extractPublishedTime(headerScope)
    },
    excerpt: summarize(textOnly, 220),
    blocks,
    warnings: ["已使用 X 长文专用提取逻辑（v2）。"]
  };
}

function collectXTextContent(doc: XCanonicalDoc): string {
  return normalizeVisibleText(
    doc.blocks
      .map((block) => {
        if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote" || block.kind === "code") {
          return [block.text, "translationText" in block ? block.translationText : undefined].filter(Boolean).join("\n");
        }

        if (block.kind === "list") {
          return block.items.join("\n");
        }

        if (block.kind === "embed-post") {
          return [block.text, block.authorName, block.authorHandle ? `@${block.authorHandle}` : undefined].filter(Boolean).join(" ");
        }

        if (block.kind === "quote-card") {
          return [block.title, block.text, block.authorName, block.authorHandle].filter(Boolean).join(" ");
        }

        return "";
      })
      .join("\n\n")
  );
}

function collectXImageUrls(doc: XCanonicalDoc): string[] {
  const images: string[] = [];

  for (const block of doc.blocks) {
    if (block.kind === "media") {
      images.push(...block.items.map((item) => item.src));
      continue;
    }

    if (block.kind === "embed-post" && block.mediaItems) {
      images.push(...block.mediaItems.map((item) => item.src));
      continue;
    }

    if (block.kind === "quote-card" && block.imageUrl) {
      images.push(block.imageUrl);
    }
  }

  return toUnique(images, (src) => src);
}

export const xSiteExtractor: SiteExtractor<XExtractionModel> = {
  id: "x",
  priority: 300,
  match: (context) => isXStatusUrl(context.url) || isXArticleUrl(context.url),
  extract: ({ doc, url }) => {
    const viewKind = resolveXViewKind(doc, url);
    if (!viewKind) {
      return {
        ok: false,
        error: X_EXTRACTION_FAILURE_MESSAGE
      };
    }

    const canonical = viewKind === "status" ? extractXStatusV2(doc, url) : extractXArticleV2(doc, url);
    if (!canonical) {
      return {
        ok: false,
        error: X_EXTRACTION_FAILURE_MESSAGE
      };
    }

    const extractorId = canonical.sourceType === "status" ? "x-status-v2" : "x-article-v2";
    const minLength = canonical.sourceType === "status" ? 20 : 120;
    const textContent = collectXTextContent(canonical);
    const imageUrls = collectXImageUrls(canonical);

    if (textContent.length < minLength && imageUrls.length === 0) {
      return {
        ok: false,
        error: X_EXTRACTION_FAILURE_MESSAGE
      };
    }

    return {
      ok: true,
      data: {
        model: { canonical, viewKind },
        sourceUrl: url,
        title: canonical.title,
        byline: canonical.author.handle ? `@${canonical.author.handle}` : canonical.author.name,
        excerpt: canonical.excerpt,
        siteName: "X",
        lang: doc.documentElement.lang || undefined,
        publishedTime: canonical.author.publishedTime,
        textContent,
        imageUrls,
        extractorId,
        layoutHint: "site-x-v2",
        warnings: canonical.warnings,
        minTextLength: minLength
      }
    };
  },
  render: (artifact) => renderXCanonicalDoc(artifact.model.canonical),
  cleanPolicy: () => X_POST_PROCESS_POLICY,
  finalize: (artifact, cleaned, context): RawExtractedArticle => {
    const raw: RawExtractedArticle = {
      sourceUrl: artifact.sourceUrl,
      title: artifact.title,
      byline: artifact.byline,
      excerpt: artifact.excerpt,
      siteName: artifact.siteName,
      lang: artifact.lang,
      publishedTime: artifact.publishedTime,
      contentHtml: cleaned.contentHtml,
      textContent: artifact.textContent ?? cleaned.textContent,
      imageUrls: artifact.imageUrls ?? cleaned.imageUrls,
      extractorId: artifact.extractorId,
      layoutHint: artifact.layoutHint,
      warnings: [...artifact.warnings, ...cleaned.warnings]
    };

    if (
      artifact.model.viewKind === "article" &&
      artifact.model.canonical.sourceType === "article" &&
      isXStatusUrl(context.url) &&
      hasXArticleReadView(context.doc)
    ) {
      raw.warnings.unshift("当前 X status 页面命中文章阅读态，已切换到长文提取逻辑。");
    }

    return raw;
  },
  retryPolicy: {
    attempts: X_EXTRACTION_RETRY_ATTEMPTS,
    delayMs: X_EXTRACTION_RETRY_DELAY_MS,
    shouldRetry: (result) => !result.ok && result.error === X_EXTRACTION_FAILURE_MESSAGE
  }
};
