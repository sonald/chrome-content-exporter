import { Readability } from "@mozilla/readability";
import {
  CONTENT_EXTRACT_MESSAGE,
  type ExtractActiveTabData,
  type RawExtractedArticle,
  type RuntimeResponse
} from "../shared/types";
import { cleanAndNormalizeHtml } from "./clean-html";
import type { MediumCanonicalBlock, MediumCanonicalDoc } from "./medium-canonical-model";
import { renderMediumCanonicalDoc } from "./medium-renderer";
import { extractWithSiteAdapters } from "./site-adapters";
import type { XCanonicalBlock, XCanonicalDoc, XMediaItem } from "./x-canonical-model";
import { renderXCanonicalDoc } from "./x-renderer";

const MIN_TEXT_LENGTH = 400;
const TEST_HOOK_QUERY_PARAM = "__ce_test_hook";
const TEST_TRIGGER_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER";
const TEST_TRIGGER_RESULT_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER_RESULT";
const X_EXTRACTION_FAILURE_MESSAGE = "该 X 页面当前无法稳定提取正文（可能需要登录或页面结构已变化）。建议使用浏览器原生打印。";
const MEDIUM_EXTRACTION_FAILURE_MESSAGE = "该 Medium 页面当前无法稳定提取正文。已尝试回退通用提取。";
const X_EXTRACTION_RETRY_ATTEMPTS = 8;
const X_EXTRACTION_RETRY_DELAY_MS = 500;

const X_CONTENT_MEDIA_PATTERN = /pbs\.twimg\.com\/(media|ext_tw_video_thumb|amplify_video_thumb)/i;
const X_NON_CONTENT_IMAGE_PATTERN = /pbs\.twimg\.com\/(profile_images|profile_banners)|abs\.twimg\.com\/emoji|twimg\.com\/emoji\/v2\/svg/i;
const X_DATE_LINK_PATTERN = /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},\s+\d{4})$/i;
const X_LATIN_CHAR_PATTERN = /[A-Za-z]/g;
const X_CJK_CHAR_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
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
const MEDIUM_IMAGE_PROMPT_PATTERN = /^press enter or click to view image in full size$/i;
const MEDIUM_RESPONSE_HEADING_PATTERN = /^no responses yet$/i;
const MEDIUM_CTA_PATTERN = /if you liked this blog post|make me happy by clapping|leave a comment please/i;
const MEDIUM_READING_TIME_PATTERN = /\b\d+\s+min read\b/i;
const MEDIUM_ACTION_LABEL_PATTERN = /^(?:listen|share|follow|clap|responses?|bookmark|add to list(?: bookmark button)?|member-only story)$/i;

interface XStatusMeta {
  handle?: string;
  statusId: string;
}

interface XArticleMeta {
  handle?: string;
  articleId: string;
}

type XResolvedViewKind = "status" | "article";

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

function isMediumUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === "medium.com" || host.endsWith(".medium.com");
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

function hasXArticleReadView(doc: Document): boolean {
  return Boolean(
    doc.querySelector("[data-testid='twitterArticleReadView']") ||
      doc.querySelector("[data-testid='twitterArticleRichTextView']")
  );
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

function renderPlainInlineHtml(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br />");
}

function extractTextWithBreaks(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  if (element.tagName.toLowerCase() === "br") {
    return "\n";
  }

  return Array.from(element.childNodes).map((child) => extractTextWithBreaks(child)).join("");
}

function serializeInlineNode(node: Node, baseUrl: string): string {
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

  const currentWeight = computed.fontWeight ?? "";
  const parentWeight = parentComputed?.fontWeight ?? "";
  if (tag !== "strong" && tag !== "b" && isBoldFontWeight(currentWeight) && !isBoldFontWeight(parentWeight)) {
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

function extractInlineRichContent(node: Element, baseUrl: string): { text: string; html?: string } {
  const text = normalizeVisibleText(node.textContent ?? "");
  if (!text) {
    return { text: "" };
  }

  const html = Array.from(node.childNodes).map((child) => serializeInlineNode(child, baseUrl)).join("").trim();
  if (!html || !/<[a-z][^>]*>/i.test(html)) {
    return { text };
  }

  return { text, html };
}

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

function countPattern(text: string, pattern: RegExp): number {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

function calcCharRatio(text: string, pattern: RegExp): number {
  const compact = text.replace(/\s+/g, "");
  if (!compact) {
    return 0;
  }

  return countPattern(compact, pattern) / compact.length;
}

function isLikelySourceText(text: string): boolean {
  const normalized = normalizeVisibleText(text);
  const compactLength = normalized.replace(/\s+/g, "").length;
  const latinRatio = calcCharRatio(normalized, X_LATIN_CHAR_PATTERN);
  const cjkRatio = calcCharRatio(normalized, X_CJK_CHAR_PATTERN);
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;

  return compactLength >= 10 && (latinRatio >= 0.3 || wordCount >= 3) && latinRatio > cjkRatio;
}

function isLikelyTranslationText(text: string): boolean {
  const normalized = normalizeVisibleText(text);
  const compactLength = normalized.replace(/\s+/g, "").length;
  const cjkRatio = calcCharRatio(normalized, X_CJK_CHAR_PATTERN);
  const latinRatio = calcCharRatio(normalized, X_LATIN_CHAR_PATTERN);

  return compactLength >= 6 && cjkRatio >= 0.18 && cjkRatio > latinRatio;
}

function isLikelyDateLabel(text: string): boolean {
  return X_DATE_LINK_PATTERN.test(normalizeVisibleText(text).replace(/\s+/g, " "));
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

function sanitizeCodeStyleValue(styleValue: string): string {
  const safeRules: string[] = [];

  for (const declaration of styleValue.split(";")) {
    const [rawProperty, ...rawValueParts] = declaration.split(":");
    const property = rawProperty?.trim().toLowerCase();
    const value = rawValueParts.join(":").trim();
    if (!property || !value) {
      continue;
    }

    const normalizedValue = value.replace(/\s+/g, " ");
    const isColorValue = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\)|[a-z]+)$/i.test(normalizedValue);

    if ((property === "color" || property === "background-color") && isColorValue) {
      safeRules.push(`${property}:${normalizedValue}`);
      continue;
    }

    if (property === "font-weight" && /^(normal|bold|[1-9]00)$/i.test(normalizedValue)) {
      safeRules.push(`${property}:${normalizedValue}`);
      continue;
    }

    if (property === "font-style" && /^(normal|italic|oblique)$/i.test(normalizedValue)) {
      safeRules.push(`${property}:${normalizedValue}`);
      continue;
    }

    if (property === "text-decoration" && /^(none|underline|line-through|underline line-through)$/i.test(normalizedValue)) {
      safeRules.push(`${property}:${normalizedValue}`);
    }
  }

  return safeRules.join("; ");
}

function serializeCodeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "");
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") {
    return "<br />";
  }

  if (tag !== "span") {
    return Array.from(element.childNodes).map((child) => serializeCodeNode(child)).join("");
  }

  const className = (element.getAttribute("class") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => /^[a-z0-9_-]+$/i.test(token))
    .join(" ");
  const style = sanitizeCodeStyleValue(element.getAttribute("style") ?? "");
  const attrs = [className ? `class="${escapeAttr(className)}"` : "", style ? `style="${escapeAttr(style)}"` : ""]
    .filter(Boolean)
    .join(" ");
  const body = Array.from(element.childNodes).map((child) => serializeCodeNode(child)).join("");

  return attrs ? `<span ${attrs}>${body}</span>` : `<span>${body}</span>`;
}

function buildSafeComputedCodeStyle(element: Element): string {
  const computed = getComputedStyle(element);
  const declarations: string[] = [];

  const color = computed.color?.trim();
  if (color && color !== "rgb(36, 36, 36)" && color !== "rgb(17, 24, 39)" && color !== "rgb(15, 23, 42)") {
    declarations.push(`color:${color}`);
  }

  const backgroundColor = computed.backgroundColor?.trim();
  if (backgroundColor && backgroundColor !== "rgba(0, 0, 0, 0)" && backgroundColor !== "transparent") {
    declarations.push(`background-color:${backgroundColor}`);
  }

  const fontWeight = computed.fontWeight?.trim();
  if (fontWeight && fontWeight !== "400") {
    declarations.push(`font-weight:${fontWeight}`);
  }

  const fontStyle = computed.fontStyle?.trim();
  if (fontStyle && fontStyle !== "normal") {
    declarations.push(`font-style:${fontStyle}`);
  }

  const textDecoration = computed.textDecorationLine?.trim();
  if (textDecoration && textDecoration !== "none") {
    declarations.push(`text-decoration:${textDecoration}`);
  }

  return declarations.join("; ");
}

function serializeMediumCodeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "");
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") {
    return "<br />";
  }

  const body = Array.from(element.childNodes).map((child) => serializeMediumCodeNode(child)).join("");
  if (tag !== "span") {
    return body;
  }

  const className = (element.getAttribute("class") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => /^[a-z0-9_-]+$/i.test(token))
    .join(" ");
  const inlineStyle = sanitizeCodeStyleValue(element.getAttribute("style") ?? "");
  const computedStyle = sanitizeCodeStyleValue(buildSafeComputedCodeStyle(element));
  const style = computedStyle || inlineStyle;
  const attrs = [className ? `class="${escapeAttr(className)}"` : "", style ? `style="${escapeAttr(style)}"` : ""]
    .filter(Boolean)
    .join(" ");

  return attrs ? `<span ${attrs}>${body}</span>` : `<span>${body}</span>`;
}

function extractMediumCodeBlockContent(blockNode: Element): { text: string; html?: string } {
  const codeElement = blockNode.matches("code, pre") ? blockNode : blockNode.querySelector("code, pre");
  if (!codeElement) {
    return {
      text: normalizeVisibleText(extractTextWithBreaks(blockNode))
    };
  }

  const text = normalizeVisibleText(extractTextWithBreaks(codeElement));
  const html = Array.from(codeElement.childNodes).map((child) => serializeMediumCodeNode(child)).join("").trim();
  return {
    text,
    html: html || undefined
  };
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

  if (className.includes("longform-code-block")) {
    return "code";
  }

  if (hasCodeBlockSignals(blockNode)) {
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

function isEmbeddedTweetRoot(node: Element): boolean {
  const dataTestId = node.getAttribute("data-testid");
  if (dataTestId !== "tweet") {
    return false;
  }

  const tag = node.tagName.toLowerCase();
  return tag === "article" || tag === "div";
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

  const hasEnoughText = (richText?.text.length ?? 0) >= 25;
  if (!hasEnoughText && mediaItems.length === 0) {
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

type XTranslatableBlock = Extract<XCanonicalBlock, { kind: "heading" | "paragraph" | "quote" }>;

function isTranslatableBlock(block: XCanonicalBlock): block is XTranslatableBlock {
  return block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote";
}

function hasCompatibleTranslationShape(current: XTranslatableBlock, next: XTranslatableBlock): boolean {
  if (current.kind === next.kind) {
    return current.kind !== "heading" || next.kind !== "heading" || current.level === next.level;
  }

  return (current.kind === "heading" || current.kind === "quote") && next.kind === "paragraph";
}

function isLikelyTranslationPair(current: XTranslatableBlock, next: XTranslatableBlock): boolean {
  if (current.translationText || !hasCompatibleTranslationShape(current, next)) {
    return false;
  }

  if (!isLikelySourceText(current.text) || !isLikelyTranslationText(next.text)) {
    return false;
  }

  const sourceLength = Math.max(normalizeVisibleText(current.text).replace(/\s+/g, "").length, 1);
  const translationLength = normalizeVisibleText(next.text).replace(/\s+/g, "").length;
  const ratio = translationLength / sourceLength;

  return ratio >= 0.15 && ratio <= 3.2;
}

function applyTranslationPairs(blocks: XCanonicalBlock[]): XCanonicalBlock[] {
  const paired: XCanonicalBlock[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const current = blocks[index];
    const next = blocks[index + 1];

    if (!current) {
      continue;
    }

    if (!next || !isTranslatableBlock(current) || !isTranslatableBlock(next)) {
      paired.push(current);
      continue;
    }

    if (!isLikelyTranslationPair(current, next)) {
      paired.push(current);
      continue;
    }

    paired.push({
      ...current,
      translationText: next.text,
      translationHtml: next.html
    });
    index += 1;
  }

  return paired;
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
  const allEmbedMedia = new Set(
    embedBlocks.flatMap((entry) => (entry.block.mediaItems ?? []).map((item) => item.src))
  );

  const compact = blocks
    .map((block, index) => ({ block, index }))
    .filter((entry) => {
      const { block, index } = entry;

      if (isTranslatableBlock(block)) {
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

          if (isNearEmbed(index) && textMatch && authorHit) {
            return true;
          }

          return false;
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

  return compact;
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

    if (!unit.matches("[data-block='true']")) {
      continue;
    }

    if (unit.closest("[data-testid='tweet']")) {
      continue;
    }

    const blockNode = unit;
    const kind = detectBlockKind(blockNode);
    const rich = extractBlockRichContent(blockNode, baseUrl);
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
        if (kind === "heading-1") {
          blocks.push({
            kind: "heading",
            level: 1,
            text,
            html: rich.html,
            translationText: rich.translationText,
            translationHtml: rich.translationHtml
          });
        } else if (kind === "heading-2") {
          blocks.push({
            kind: "heading",
            level: 2,
            text,
            html: rich.html,
            translationText: rich.translationText,
            translationHtml: rich.translationHtml
          });
        } else if (kind === "heading-3") {
          blocks.push({
            kind: "heading",
            level: 3,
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
          const code = extractCodeBlockContent(blockNode);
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

    const mediaItems = extractMediaItems(blockNode, baseUrl);
    if (mediaItems.length > 0) {
      blocks.push({ kind: "media", items: mediaItems });
    }
  }

  flushPendingList();

  return applyTranslationPairs(removeDuplicateEmbedRepresentations(blocks));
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
        return (
          href.includes(`/${meta.handle ?? ""}/article/${meta.articleId}`) ||
          href.includes(`/article/${meta.articleId}`)
        );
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

  const richTextLength = normalizeVisibleText(richRoot.textContent ?? "").length;
  if (richTextLength < 120) {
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

type MediumTranslatableBlock = Extract<MediumCanonicalBlock, { kind: "heading" | "paragraph" | "quote" }>;

function extractMediumReadingTime(article: Element): string | undefined {
  const normalized = normalizeVisibleText(article.textContent ?? "");
  return normalized.match(MEDIUM_READING_TIME_PATTERN)?.[0];
}

function isMediumLinkCard(anchor: Element): boolean {
  if (anchor.tagName.toLowerCase() !== "a" || !anchor.getAttribute("href")) {
    return false;
  }

  if (anchor.parentElement?.closest("p, li, blockquote, figcaption")) {
    return false;
  }

  const hasStructuredChildren = Boolean(anchor.querySelector("h2, h3, h4, p"));
  const textLength = normalizeVisibleText(anchor.textContent ?? "").length;
  return hasStructuredChildren && textLength >= 24;
}

function isMediumNoiseNode(node: Element): boolean {
  if (node.closest("nav, footer, contentinfo, aside")) {
    return true;
  }

  const tag = node.tagName.toLowerCase();
  if (tag === "figure" || tag === "hr" || tag === "pre" || tag === "ul" || tag === "ol") {
    return false;
  }

  const text = normalizeVisibleText(node.textContent ?? "");
  if (!text) {
    return true;
  }

  if (text.length <= 24 && (MEDIUM_ACTION_LABEL_PATTERN.test(text) || /^\d+$/.test(text))) {
    return true;
  }

  if (tag === "p" && MEDIUM_CTA_PATTERN.test(text)) {
    return true;
  }

  if (/^h[2-4]$/i.test(node.tagName) && MEDIUM_RESPONSE_HEADING_PATTERN.test(text)) {
    return true;
  }

  return false;
}

function isMediumBodyStartCandidate(node: Element): boolean {
  const tag = node.tagName.toLowerCase();
  if (tag === "figure" || tag === "pre" || tag === "blockquote" || tag === "ul" || tag === "ol" || tag === "hr") {
    return true;
  }

  if (tag === "a") {
    return isMediumLinkCard(node);
  }

  const text = normalizeVisibleText(node.textContent ?? "");
  if (!text) {
    return false;
  }

  if (tag === "p") {
    return text.length >= 32 || /[.!?。！？:：]/.test(text) || /[A-Za-z0-9_]+\([^)]*\)/.test(text);
  }

  if (/^h[2-4]$/.test(tag)) {
    return text.length >= 6 && !MEDIUM_ACTION_LABEL_PATTERN.test(text);
  }

  return false;
}

function findMediumSubtitleNode(article: Element, doc: Document, titleNode?: Element | null): Element | null {
  const candidates = Array.from(article.querySelectorAll("h2"));
  if (!titleNode || candidates.length === 0) {
    return null;
  }

  const description = getMetaContent(doc, [
    "meta[property='og:description']",
    "meta[name='twitter:description']",
    "meta[name='description']"
  ]);
  const firstBodyBlock = article.querySelector("p, blockquote, pre, figure, ul, ol, hr");

  const matchingMeta = description
    ? candidates.find((node) => normalizeComparableText(node.textContent ?? "") === normalizeComparableText(description))
    : undefined;
  if (matchingMeta && (!firstBodyBlock || matchingMeta.compareDocumentPosition(firstBodyBlock) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    return matchingMeta;
  }

  return candidates.find((node) => {
    if (node === titleNode || node.closest("a[href]")) {
      return false;
    }

    if (firstBodyBlock && !(node.compareDocumentPosition(firstBodyBlock) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      return false;
    }

    return normalizeVisibleText(node.textContent ?? "").length > 0;
  }) ?? null;
}

function extractMediumFigureBlock(figure: Element, baseUrl: string): Extract<MediumCanonicalBlock, { kind: "figure" }> | null {
  const clone = figure.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("button, [role='button']").forEach((node) => node.remove());

  const image = clone.querySelector("img[src]");
  const rawSrc = image instanceof HTMLImageElement ? (image.currentSrc || image.getAttribute("src") || "") : "";
  if (!rawSrc) {
    return null;
  }

  const captionNode = clone.querySelector("figcaption");
  const captionRich = captionNode ? extractBlockRichContent(captionNode, baseUrl) : null;
  const captionText = captionRich?.text && !MEDIUM_IMAGE_PROMPT_PATTERN.test(captionRich.text) ? captionRich.text : undefined;

  return {
    kind: "figure",
    src: absolutize(rawSrc, baseUrl),
    alt: image?.getAttribute("alt") ?? undefined,
    href: image?.closest("a[href]")?.getAttribute("href") ? absolutize(image.closest("a[href]")?.getAttribute("href") ?? "", baseUrl) : undefined,
    captionText,
    captionHtml: captionText ? captionRich?.html : undefined,
    captionTranslationText: captionText ? captionRich?.translationText : undefined,
    captionTranslationHtml: captionText ? captionRich?.translationHtml : undefined
  };
}

function extractMediumLinkCard(anchor: Element, baseUrl: string): Extract<MediumCanonicalBlock, { kind: "link-card" }> | null {
  const href = anchor.getAttribute("href");
  if (!href) {
    return null;
  }

  const title = normalizeVisibleText(
    anchor.querySelector("h2, h3, h4")?.textContent ?? anchor.querySelector("strong")?.textContent ?? ""
  );
  const text = normalizeVisibleText(
    anchor.querySelector("p")?.textContent ?? anchor.querySelector("h3, h4")?.textContent ?? anchor.textContent ?? ""
  );
  const absoluteHref = absolutize(href, baseUrl);

  let domain: string | undefined;
  try {
    domain = new URL(absoluteHref).hostname.replace(/^www\./, "");
  } catch {
    domain = undefined;
  }

  return {
    kind: "link-card",
    href: absoluteHref,
    title: title || undefined,
    text: text && text !== title && text !== domain ? summarize(text, 220) : undefined,
    domain
  };
}

function isMediumTranslatableBlock(block: MediumCanonicalBlock): block is MediumTranslatableBlock {
  return block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote";
}

function hasCompatibleMediumTranslationShape(current: MediumTranslatableBlock, next: MediumTranslatableBlock): boolean {
  if (current.kind === next.kind) {
    return current.kind !== "heading" || next.kind !== "heading" || current.level === next.level;
  }

  return (current.kind === "heading" || current.kind === "quote") && next.kind === "paragraph";
}

function isLikelyMediumTranslationPair(current: MediumTranslatableBlock, next: MediumTranslatableBlock): boolean {
  if (current.translationText || !hasCompatibleMediumTranslationShape(current, next)) {
    return false;
  }

  if (!isLikelySourceText(current.text) || !isLikelyTranslationText(next.text)) {
    return false;
  }

  const sourceLength = Math.max(normalizeVisibleText(current.text).replace(/\s+/g, "").length, 1);
  const translationLength = normalizeVisibleText(next.text).replace(/\s+/g, "").length;
  const ratio = translationLength / sourceLength;

  return ratio >= 0.15 && ratio <= 3.2;
}

function applyMediumTranslationPairs(blocks: MediumCanonicalBlock[]): MediumCanonicalBlock[] {
  const paired: MediumCanonicalBlock[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const current = blocks[index];
    const next = blocks[index + 1];

    if (!current) {
      continue;
    }

    if (!next || !isMediumTranslatableBlock(current) || !isMediumTranslatableBlock(next)) {
      paired.push(current);
      continue;
    }

    if (!isLikelyMediumTranslationPair(current, next)) {
      paired.push(current);
      continue;
    }

    paired.push({
      ...current,
      translationText: next.text,
      translationHtml: next.html
    });
    index += 1;
  }

  return paired;
}

function extractMediumBodyBlocks(
  article: Element,
  baseUrl: string,
  titleNode?: Element | null,
  subtitleNode?: Element | null
): MediumCanonicalBlock[] {
  const selectors = "h1,h2,h3,h4,p,blockquote,pre,figure,hr,ul,ol,a[href]";
  const candidates = Array.from(article.querySelectorAll(selectors)).filter((node) => {
    if (node === titleNode || node === subtitleNode || isMediumNoiseNode(node)) {
      return false;
    }

    const tag = node.tagName.toLowerCase();
    const cardAncestor = node.parentElement?.closest("a[href]");
    if (cardAncestor && isMediumLinkCard(cardAncestor)) {
      return false;
    }

    if (tag === "a") {
      return isMediumLinkCard(node);
    }

    if (node.parentElement?.closest("figure, pre, blockquote")) {
      return false;
    }

    if (!["ul", "ol"].includes(tag) && node.parentElement?.closest("ul, ol")) {
      return false;
    }

    return true;
  });

  const blocks: MediumCanonicalBlock[] = [];
  const startIndex = candidates.findIndex((node) => isMediumBodyStartCandidate(node));
  const bodyCandidates = startIndex >= 0 ? candidates.slice(startIndex) : candidates;

  for (const node of bodyCandidates) {
    const tag = node.tagName.toLowerCase();

    if (tag === "h2" || tag === "h3" || tag === "h4") {
      const rich = extractBlockRichContent(node, baseUrl);
      if (!rich.text) {
        continue;
      }

      blocks.push({
        kind: "heading",
        level: tag === "h2" ? 2 : tag === "h3" ? 3 : 4,
        text: rich.text,
        html: rich.html,
        translationText: rich.translationText,
        translationHtml: rich.translationHtml
      });
      continue;
    }

    if (tag === "p") {
      const rich = extractBlockRichContent(node, baseUrl);
      if (!rich.text || MEDIUM_CTA_PATTERN.test(rich.text)) {
        continue;
      }

      blocks.push({
        kind: "paragraph",
        text: rich.text,
        html: rich.html,
        translationText: rich.translationText,
        translationHtml: rich.translationHtml
      });
      continue;
    }

    if (tag === "blockquote") {
      const rich = extractBlockRichContent(node, baseUrl);
      if (!rich.text) {
        continue;
      }

      blocks.push({
        kind: "quote",
        text: rich.text,
        html: rich.html,
        translationText: rich.translationText,
        translationHtml: rich.translationHtml
      });
      continue;
    }

    if (tag === "pre") {
      const code = extractMediumCodeBlockContent(node);
      const text = code.text;
      if (!text) {
        continue;
      }

      blocks.push({
        kind: "code",
        text,
        html: code.html
      });
      continue;
    }

    if (tag === "figure") {
      const figure = extractMediumFigureBlock(node, baseUrl);
      if (figure) {
        blocks.push(figure);
      }
      continue;
    }

    if (tag === "hr") {
      blocks.push({ kind: "divider" });
      continue;
    }

    if (tag === "ul" || tag === "ol") {
      const items = Array.from(node.querySelectorAll(":scope > li"))
        .map((item) => normalizeVisibleText(item.textContent ?? ""))
        .filter(Boolean);
      if (items.length === 0) {
        continue;
      }

      blocks.push({
        kind: "list",
        ordered: tag === "ol",
        items
      });
      continue;
    }

    if (tag === "a") {
      const card = extractMediumLinkCard(node, baseUrl);
      if (card) {
        blocks.push(card);
      }
    }
  }

  return applyMediumTranslationPairs(blocks);
}

function collectMediumTextContent(doc: MediumCanonicalDoc): string {
  return normalizeVisibleText(
    [
      doc.title,
      doc.titleTranslationText,
      doc.subtitle,
      doc.subtitleTranslationText,
      ...doc.blocks.map((block) => {
        if (block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote") {
          return [block.text, block.translationText].filter(Boolean).join("\n");
        }

        if (block.kind === "list") {
          return block.items.join("\n");
        }

        if (block.kind === "code") {
          return block.text;
        }

        if (block.kind === "figure") {
          return [block.captionText, block.captionTranslationText].filter(Boolean).join("\n");
        }

        if (block.kind === "link-card") {
          return [block.title, block.text, block.domain].filter(Boolean).join(" ");
        }

        return "";
      })
    ].join("\n\n")
  );
}

function collectMediumImageUrls(doc: MediumCanonicalDoc): string[] {
  return toUnique(
    doc.blocks
      .filter((block): block is Extract<MediumCanonicalBlock, { kind: "figure" }> => block.kind === "figure")
      .map((block) => block.src),
    (src) => src
  );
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

function extractMediumArticle(doc: Document, url: string): RuntimeResponse<RawExtractedArticle> {
  const article = doc.querySelector("article");
  if (!article) {
    return {
      ok: false,
      error: MEDIUM_EXTRACTION_FAILURE_MESSAGE
    };
  }

  const titleNode = article.querySelector("h1");
  const titleRich = titleNode ? extractBlockRichContent(titleNode, url) : null;
  const title = titleRich?.text || normalizeVisibleText(getMetaContent(doc, ["meta[property='og:title']", "meta[name='twitter:title']"]) ?? "");
  if (!title) {
    return {
      ok: false,
      error: MEDIUM_EXTRACTION_FAILURE_MESSAGE
    };
  }

  const subtitleNode = findMediumSubtitleNode(article, doc, titleNode);
  const subtitleRich = subtitleNode ? extractBlockRichContent(subtitleNode, url) : null;
  const authorName = getMetaContent(doc, ["meta[name='author']"]) ?? "Medium 作者";
  const profileUrl = getMetaContent(doc, ["meta[property='article:author']"]);
  const publishedTime = getMetaContent(doc, ["meta[property='article:published_time']", "meta[name='date']"]);

  const canonical: MediumCanonicalDoc = {
    sourceUrl: url,
    title,
    titleTranslationText: titleRich?.translationText,
    titleTranslationHtml: titleRich?.translationHtml,
    subtitle: subtitleRich?.text || undefined,
    subtitleTranslationText: subtitleRich?.translationText,
    subtitleTranslationHtml: subtitleRich?.translationHtml,
    siteName: "Medium",
    author: {
      name: authorName,
      profileUrl,
      publishedTime,
      readingTime: extractMediumReadingTime(article)
    },
    blocks: extractMediumBodyBlocks(article, url, titleNode, subtitleNode),
    warnings: ["已使用 Medium 文章专用提取逻辑（v1）。"]
  };

  const textContent = collectMediumTextContent(canonical);
  const imageUrls = collectMediumImageUrls(canonical);
  if (textContent.length < 120 && imageUrls.length === 0) {
    return {
      ok: false,
      error: MEDIUM_EXTRACTION_FAILURE_MESSAGE
    };
  }

  const rendered = renderMediumCanonicalDoc(canonical);
  const cleaned = cleanAndNormalizeHtml(rendered, url, {
    minTextLength: 120,
    siteName: "Medium",
    extractorId: "medium-v1"
  });

  return {
    ok: true,
    data: {
      sourceUrl: url,
      title: canonical.title,
      byline: canonical.author.name,
      excerpt: canonical.subtitle,
      siteName: "Medium",
      lang: doc.documentElement.lang || undefined,
      publishedTime: canonical.author.publishedTime,
      contentHtml: cleaned.contentHtml,
      textContent,
      imageUrls,
      extractorId: "medium-v1",
      layoutHint: "site-medium",
      warnings: [...canonical.warnings, ...cleaned.warnings]
    }
  };
}

function extractGenericArticle(doc: Document, url: string, extraWarnings: string[] = []): RuntimeResponse<RawExtractedArticle> {
  const warnings: string[] = [...extraWarnings];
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

  return {
    ok: true,
    data: {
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
    },
    warning: cleaned.textContent.length < MIN_TEXT_LENGTH ? "正文可能不完整，建议同时尝试浏览器原生打印。" : undefined
  };
}

function extractXArticle(doc: Document, url: string, viewKind: XResolvedViewKind): RuntimeResponse<RawExtractedArticle> {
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

  if (viewKind === "article" && canonical.sourceType === "article" && isXStatusUrl(url) && hasXArticleReadView(doc)) {
    raw.warnings.unshift("当前 X status 页面命中文章阅读态，已切换到长文提取逻辑。");
  }

  return {
    ok: true,
    data: raw
  };
}

export function extractMainFromDocument(doc: Document, url: string): RuntimeResponse<RawExtractedArticle> {
  if (isXStatusUrl(url) || isXArticleUrl(url)) {
    const viewKind = resolveXViewKind(doc, url);
    if (!viewKind) {
      return {
        ok: false,
        error: X_EXTRACTION_FAILURE_MESSAGE
      };
    }

    return extractXArticle(doc, url, viewKind);
  }

  if (isMediumUrl(url)) {
    const mediumResult = extractMediumArticle(doc, url);
    if (mediumResult.ok) {
      return mediumResult;
    }

    return extractGenericArticle(doc, url, ["Medium 专用提取未命中，已回退到通用提取。"]);
  }

  return extractGenericArticle(doc, url);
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
    if (new URL(url).searchParams.get(TEST_HOOK_QUERY_PARAM) === "1") {
      return true;
    }
  } catch {
    // Ignore malformed or rewritten URLs and fall back to navigation entries below.
  }

  try {
    const navigationEntries = globalThis.performance?.getEntriesByType?.("navigation") ?? [];
    return navigationEntries.some((entry) => {
      const entryUrl = typeof (entry as PerformanceEntry & { name?: string }).name === "string"
        ? (entry as PerformanceEntry & { name?: string }).name
        : "";
      return entryUrl ? new URL(entryUrl).searchParams.get(TEST_HOOK_QUERY_PARAM) === "1" : false;
    });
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
