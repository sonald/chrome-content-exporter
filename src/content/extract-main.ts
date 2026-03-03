import { Readability } from "@mozilla/readability";
import {
  CONTENT_EXTRACT_MESSAGE,
  type ExtractActiveTabData,
  type RawExtractedArticle,
  type RuntimeResponse
} from "../shared/types";
import { cleanAndNormalizeHtml } from "./clean-html";
import { extractWithSiteAdapters } from "./site-adapters";
import type { XCanonicalBlock, XCanonicalDoc, XMediaItem } from "./x-canonical-model";
import { renderXCanonicalDoc } from "./x-renderer";

const MIN_TEXT_LENGTH = 400;
const TEST_HOOK_QUERY_PARAM = "__ce_test_hook";
const TEST_TRIGGER_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER";
const TEST_TRIGGER_RESULT_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER_RESULT";
const X_EXTRACTION_FAILURE_MESSAGE = "该 X 页面当前无法稳定提取正文（可能需要登录或页面结构已变化）。建议使用浏览器原生打印。";
const X_EXTRACTION_RETRY_ATTEMPTS = 8;
const X_EXTRACTION_RETRY_DELAY_MS = 500;

const X_CONTENT_MEDIA_PATTERN = /pbs\.twimg\.com\/(media|ext_tw_video_thumb|amplify_video_thumb)/i;
const X_NON_CONTENT_IMAGE_PATTERN = /pbs\.twimg\.com\/(profile_images|profile_banners)|abs\.twimg\.com\/emoji|twimg\.com\/emoji\/v2\/svg/i;

interface XStatusMeta {
  handle?: string;
  statusId: string;
}

interface XArticleMeta {
  handle?: string;
  articleId: string;
}

function normalizeVisibleText(input: string): string {
  return input
    .replace(/[\u200B-\u200D\u2060\uFEFF\u2066-\u2069]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function absolutize(url: string, baseUrl: string): string {
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    return url;
  }
}

function toUnique<T>(items: T[], keyGetter: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];

  for (const item of items) {
    const key = keyGetter(item);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    out.push(item);
  }

  return out;
}

function isXHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com";
}

function isXStatusUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isXHost(parsed.hostname) && /^\/[^/]+\/status\/\d+/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isXArticleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isXHost(parsed.hostname) && /^\/[^/]+\/article\/\d+/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function extractTextWithLineBreaks(node: Element): string {
  const cloned = node.cloneNode(true) as HTMLElement;
  cloned.querySelectorAll("br").forEach((item) => item.replaceWith("\n"));
  return normalizeVisibleText(cloned.textContent ?? "");
}

function titleFallbackForX(doc: Document): string {
  return normalizeVisibleText(doc.title.replace(/\s*\/\s*(X|Twitter)\s*$/i, "").replace(/^"(.*)"$/, "$1"));
}

function firstText(root: ParentNode, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const node = root.querySelector(selector);
    if (!node) {
      continue;
    }

    const text = normalizeVisibleText(node.textContent ?? "");
    if (text) {
      return text;
    }
  }

  return undefined;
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
  const avatar = Array.from(root.querySelectorAll("img[src]"))
    .map((img) => absolutize(img.getAttribute("src") ?? "", baseUrl))
    .find((src) => /pbs\.twimg\.com\/profile_images/i.test(src));

  return avatar;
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

function summarize(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, maxLength).trimEnd()}...`;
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

    const allText = normalizeVisibleText(container.textContent ?? "");
    if (!allText) {
      continue;
    }

    const image = Array.from(container.querySelectorAll("img[src]"))
      .map((img) => absolutize(img.getAttribute("src") ?? "", baseUrl))
      .find((src) => isXContentMediaUrl(src) && !isXNonContentImageUrl(src));

    const linkTitle = normalizeVisibleText(anchor.textContent ?? "");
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
  const text = tweetTextNode
    ? extractTextWithLineBreaks(tweetTextNode)
    : normalizeVisibleText(Array.from(article.querySelectorAll("div[lang], span[lang]")).map((node) => node.textContent ?? "").join("\n")) ||
      extractFallbackStatusText(article);

  if (text) {
    blocks.push({
      kind: "paragraph",
      text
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

  if (className.includes("longform-code-block")) {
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

function extractBlockText(blockNode: Element): string {
  const textNodes = Array.from(blockNode.querySelectorAll("[data-text='true']"));
  if (textNodes.length > 0) {
    const text = normalizeVisibleText(textNodes.map((item) => item.textContent ?? "").join(""));
    if (text) {
      return text;
    }
  }

  return normalizeVisibleText(blockNode.textContent ?? "");
}

function extractXArticleBodyBlocks(richRoot: Element, baseUrl: string): XCanonicalBlock[] {
  const blocks: XCanonicalBlock[] = [];
  const seenQuoteHrefs = new Set<string>();
  let pendingList: { ordered: boolean; items: string[] } | null = null;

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

  for (const blockNode of Array.from(richRoot.querySelectorAll("[data-block='true']"))) {
    const kind = detectBlockKind(blockNode);
    const text = extractBlockText(blockNode);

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
        if (kind === "heading-1") {
          blocks.push({ kind: "heading", level: 1, text });
        } else if (kind === "heading-2") {
          blocks.push({ kind: "heading", level: 2, text });
        } else if (kind === "heading-3") {
          blocks.push({ kind: "heading", level: 3, text });
        } else if (kind === "quote") {
          blocks.push({ kind: "quote", text });
        } else if (kind === "code") {
          blocks.push({ kind: "code", text });
        } else {
          blocks.push({ kind: "paragraph", text });
        }
      }
    }

    const mediaItems = extractMediaItems(blockNode, baseUrl);
    if (mediaItems.length > 0) {
      blocks.push({ kind: "media", items: mediaItems });
    }

    blocks.push(...extractQuoteCards(blockNode, baseUrl, seenQuoteHrefs));
  }

  flushPendingList();

  return blocks;
}

function findPrimaryXConversationArticle(doc: Document, meta: XArticleMeta): Element | null {
  const candidates = Array.from(doc.querySelectorAll("article[data-testid='tweet'], article"));
  if (candidates.length === 0) {
    return null;
  }

  const byArticleLink = candidates.find((article) =>
    Array.from(article.querySelectorAll("a[href]")).some((link) => {
      const href = link.getAttribute("href") ?? "";
      return (
        href.includes(`/${meta.handle ?? ""}/article/${meta.articleId}`) ||
        href.includes(`/article/${meta.articleId}`)
      );
    })
  );
  if (byArticleLink) {
    return byArticleLink;
  }

  return candidates.find((article) => article.querySelector("[data-testid='User-Name']")) ?? candidates[0] ?? null;
}

function extractXArticleFromConversationFallback(doc: Document, url: string, meta: XArticleMeta): XCanonicalDoc | null {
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
      name: extractAuthorName(article, meta.handle),
      handle: meta.handle,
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
  if (!meta) {
    return null;
  }

  const readRoot = doc.querySelector("[data-testid='twitterArticleReadView']");
  const richRoot = readRoot?.querySelector("[data-testid='twitterArticleRichTextView']") ?? doc.querySelector("[data-testid='twitterArticleRichTextView']");
  if (!readRoot || !richRoot) {
    return extractXArticleFromConversationFallback(doc, url, meta);
  }

  const richTextLength = normalizeVisibleText(richRoot.textContent ?? "").length;
  if (richTextLength < 120) {
    return null;
  }

  const title =
    firstText(readRoot, ["[data-testid='twitter-article-title']", "h1", "h2"]) ?? titleFallbackForX(doc) ?? "X 长文";

  const headerScope = readRoot.querySelector("[data-testid='UserAvatar-Container']")?.closest("div") ?? readRoot;
  const blocks = extractXArticleBodyBlocks(richRoot, url);

  const topMediaItems = extractMediaItems(readRoot, url);
  if (topMediaItems.length > 0) {
    const already = new Set(
      blocks
        .filter((block): block is Extract<XCanonicalBlock, { kind: "media" }> => block.kind === "media")
        .flatMap((block) => block.items.map((item) => item.src))
    );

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
      name: extractAuthorName(headerScope, meta.handle),
      handle: meta.handle,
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
          return block.text;
        }

        if (block.kind === "list") {
          return block.items.join("\n");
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

    if (block.kind === "quote-card" && block.imageUrl) {
      images.push(block.imageUrl);
    }
  }

  return toUnique(images, (src) => src);
}

function getMetaContent(doc: Document, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const value = doc.querySelector(selector)?.getAttribute("content")?.trim();
    if (value) {
      return value;
    }
  }

  return undefined;
}

function fallbackReadability(doc: Document): { title?: string; byline?: string; excerpt?: string; contentHtml: string } | null {
  try {
    const cloned = doc.cloneNode(true) as Document;
    const parsed = new Readability(cloned).parse();
    if (!parsed) {
      return null;
    }

    return {
      title: parsed.title,
      byline: parsed.byline ?? undefined,
      excerpt: parsed.excerpt ?? undefined,
      contentHtml: parsed.content
    };
  } catch {
    return null;
  }
}

function pickBaseUrlForNormalization(doc: Document, fallbackUrl: string): string {
  const baseCandidates = [doc.querySelector("base")?.getAttribute("href"), doc.baseURI, fallbackUrl].filter(
    (value): value is string => Boolean(value)
  );

  for (const candidate of baseCandidates) {
    try {
      return new URL(candidate, fallbackUrl).toString();
    } catch {
      continue;
    }
  }

  return fallbackUrl;
}

function extractXArticle(doc: Document, url: string): RuntimeResponse<RawExtractedArticle> {
  const canonical = isXStatusUrl(url) ? extractXStatusV2(doc, url) : extractXArticleV2(doc, url);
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

  const rendered = renderXCanonicalDoc(canonical);
  const cleaned = cleanAndNormalizeHtml(rendered, url, {
    minTextLength: minLength,
    siteName: "X",
    extractorId
  });

  const raw: RawExtractedArticle = {
    sourceUrl: url,
    title: canonical.title,
    byline: canonical.author.handle ? `@${canonical.author.handle}` : canonical.author.name,
    excerpt: canonical.excerpt,
    siteName: "X",
    lang: doc.documentElement.lang || undefined,
    publishedTime: canonical.author.publishedTime,
    contentHtml: cleaned.contentHtml,
    textContent,
    imageUrls,
    extractorId,
    layoutHint: "site-x-v2",
    warnings: [...canonical.warnings, ...cleaned.warnings]
  };

  return {
    ok: true,
    data: raw
  };
}

export function extractMainFromDocument(doc: Document, url: string): RuntimeResponse<RawExtractedArticle> {
  if (isXStatusUrl(url) || isXArticleUrl(url)) {
    return extractXArticle(doc, url);
  }

  const warnings: string[] = [];
  let title: string | undefined;
  let byline: string | undefined;
  let excerpt: string | undefined;
  let siteName: string | undefined;
  let rawHtml = "";
  let extractorId: RawExtractedArticle["extractorId"] = "generic";
  let layoutHint: RawExtractedArticle["layoutHint"] = "default";

  const adapterResult = extractWithSiteAdapters(doc, url);
  if (adapterResult) {
    title = adapterResult.title;
    byline = adapterResult.byline;
    siteName = adapterResult.siteName;
    warnings.push(...adapterResult.warnings);
    rawHtml = adapterResult.contentElement.innerHTML;

    if (siteName?.toLowerCase() === "arxiv") {
      layoutHint = "site-arxiv";
    }
  }

  const adapterTextLength = rawHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
  if (!rawHtml || adapterTextLength < MIN_TEXT_LENGTH) {
    const readabilityResult = fallbackReadability(doc);
    if (!readabilityResult) {
      return {
        ok: false,
        error: "无法提取该页面正文。"
      };
    }

    title = title ?? readabilityResult.title;
    byline = byline ?? readabilityResult.byline;
    excerpt = readabilityResult.excerpt;
    rawHtml = readabilityResult.contentHtml;
    warnings.push("已使用 Readability 回退提取。");
  }

  const baseUrlForAssets = pickBaseUrlForNormalization(doc, url);
  const cleaned = cleanAndNormalizeHtml(rawHtml, baseUrlForAssets, {
    minTextLength: MIN_TEXT_LENGTH,
    siteName,
    extractorId
  });
  warnings.push(...cleaned.warnings);

  const result: RawExtractedArticle = {
    sourceUrl: url,
    title: title ?? doc.title ?? "Untitled",
    byline,
    excerpt,
    siteName,
    lang: doc.documentElement.lang || undefined,
    publishedTime: getMetaContent(doc, [
      "meta[property='article:published_time']",
      "meta[name='pubdate']",
      "meta[name='date']",
      "meta[itemprop='datePublished']"
    ]),
    contentHtml: cleaned.contentHtml,
    textContent: cleaned.textContent,
    imageUrls: cleaned.imageUrls,
    extractorId,
    layoutHint,
    warnings
  };

  return {
    ok: true,
    data: result,
    warning: cleaned.textContent.length < MIN_TEXT_LENGTH ? "正文可能不完整，建议同时尝试浏览器原生打印。" : undefined
  };
}

async function extractMainFromDocumentWithRetry(doc: Document, url: string): Promise<RuntimeResponse<RawExtractedArticle>> {
  const isXTarget = isXStatusUrl(url) || isXArticleUrl(url);
  if (!isXTarget) {
    return extractMainFromDocument(doc, url);
  }

  let result = extractMainFromDocument(doc, url);
  if (result.ok || result.error !== X_EXTRACTION_FAILURE_MESSAGE) {
    return result;
  }

  for (let attempt = 1; attempt < X_EXTRACTION_RETRY_ATTEMPTS; attempt += 1) {
    await waitFor(X_EXTRACTION_RETRY_DELAY_MS);
    result = extractMainFromDocument(doc, url);
    if (result.ok || result.error !== X_EXTRACTION_FAILURE_MESSAGE) {
      return result;
    }
  }

  return result;
}

function isTestHookEnabled(url: string): boolean {
  try {
    return new URL(url).searchParams.get(TEST_HOOK_QUERY_PARAM) === "1";
  } catch {
    return false;
  }
}

function bindTestHookBridge(): void {
  if (!isTestHookEnabled(location.href) || !chrome.runtime?.sendMessage) {
    return;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || typeof event.data !== "object") {
      return;
    }

    const payload = event.data as { type?: string; requestId?: string };
    if (payload.type !== TEST_TRIGGER_MESSAGE) {
      return;
    }

    const requestId = typeof payload.requestId === "string" ? payload.requestId : String(Date.now());
    void chrome.runtime
      .sendMessage({
        type: "EXTRACT_ACTIVE_TAB"
      })
      .then((result: RuntimeResponse<ExtractActiveTabData>) => {
        window.postMessage(
          {
            type: TEST_TRIGGER_RESULT_MESSAGE,
            requestId,
            result
          },
          "*"
        );
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        window.postMessage(
          {
            type: TEST_TRIGGER_RESULT_MESSAGE,
            requestId,
            result: {
              ok: false,
              error: `测试触发失败：${message}`
            } satisfies RuntimeResponse<ExtractActiveTabData>
          },
          "*"
        );
      });
  });
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      return;
    }

    const payload = message as { type?: string };
    if (payload.type !== CONTENT_EXTRACT_MESSAGE) {
      return;
    }

    void extractMainFromDocumentWithRetry(document, location.href)
      .then((response) => sendResponse(response))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        sendResponse({
          ok: false,
          error: `内容提取失败：${message}`
        });
      });

    return true;
  });
}

bindTestHookBridge();
