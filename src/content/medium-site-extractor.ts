import type { MediumCanonicalBlock, MediumCanonicalDoc } from "./medium-canonical-model";
import { renderMediumCanonicalDoc } from "./medium-renderer";
import {
  absolutize,
  extractTextWithBreaks,
  getMetaContent,
  normalizeVisibleText,
  summarize
} from "./extract-helpers";
import type { ExtractionContext, ExtractorArtifact, SiteExtractor } from "./extractor-contracts";
import { MEDIUM_POST_PROCESS_POLICY } from "./clean-html";
import { buildSafeComputedCodeStyle, serializeCodeNode } from "./code-serialization";
import { serializeMathNode, textContentWithoutMathDuplicates } from "./math-serialization";
import { mergeTranslationPair, pairAdjacentTranslations, type TranslationPairCandidate } from "./translation-pairing";

const MEDIUM_EXTRACTION_FAILURE_MESSAGE = "该 Medium 页面当前无法稳定提取正文。已尝试回退通用提取。";
const MEDIUM_IMAGE_PROMPT_PATTERN = /^press enter or click to view image in full size$/i;
const MEDIUM_RESPONSE_HEADING_PATTERN = /^no responses yet$/i;
const MEDIUM_CTA_PATTERN = /if you liked this blog post|make me happy by clapping|leave a comment please/i;
const MEDIUM_READING_TIME_PATTERN = /\b\d+\s+min read\b/i;
const MEDIUM_ACTION_LABEL_PATTERN = /^(?:listen|share|follow|clap|responses?|bookmark|add to list(?: bookmark button)?|member-only story)$/i;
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
const INLINE_ALLOWED_TAGS = new Set(["strong", "em", "b", "i", "u", "s", "sub", "sup", "code", "a", "br"]);

interface MediumExtractionModel {
  canonical: MediumCanonicalDoc;
}

interface ExtractedRichContent {
  text: string;
  html?: string;
  translationText?: string;
  translationHtml?: string;
}

type MediumTranslatableBlock = Extract<MediumCanonicalBlock, { kind: "heading" | "paragraph" | "quote" }>;

function isMediumUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "medium.com" || host.endsWith(".medium.com");
  } catch {
    return false;
  }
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

function renderPlainInlineHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\n/g, "<br />");
}

function serializeInlineNode(node: Node, baseUrl: string): string {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const mathHtml = serializeMathNode(node);
    if (mathHtml) {
      return mathHtml;
    }
  }

  if (node.nodeType === Node.TEXT_NODE) {
    return renderPlainInlineHtml(node.textContent ?? "").replace(/<br \/>/g, "");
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

  if (!INLINE_ALLOWED_TAGS.has(tag)) {
    return wrapInlineSemanticHtml(children, element);
  }

  if (tag === "a") {
    const href = element.getAttribute("href");
    if (!href) {
      return wrapInlineSemanticHtml(children, element);
    }

    return wrapInlineSemanticHtml(
      `<a href="${absolutize(href, baseUrl)}" target="_blank" rel="noopener noreferrer nofollow">${children}</a>`,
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
): Pick<ExtractedRichContent, "translationText" | "translationHtml"> {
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

function extractBlockRichContent(blockNode: Element, baseUrl: string): ExtractedRichContent {
  const translation = extractImmersiveTranslationContent(blockNode, baseUrl);
  const sourceNode = translation.translationText ? (blockNode.cloneNode(true) as Element) : blockNode;
  if (sourceNode !== blockNode) {
    removeImmersiveTranslationNodes(sourceNode);
  }

  const text = normalizeVisibleText(textContentWithoutMathDuplicates(sourceNode));
  if (!text) {
    return { text: "", ...translation };
  }

  const html = Array.from(sourceNode.childNodes).map((child) => serializeInlineNode(child, baseUrl)).join("").trim();
  return {
    text,
    html: html && /<[a-z][^>]*>/i.test(html) ? html : undefined,
    ...translation
  };
}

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

function normalizeComparableText(text: string): string {
  return normalizeVisibleText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff]+/g, " ");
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

function applyMediumTranslationPairs(blocks: MediumCanonicalBlock[]): MediumCanonicalBlock[] {
  return pairAdjacentTranslations(blocks, {
    isTranslatable: isMediumTranslatableBlock as (block: MediumCanonicalBlock) => block is MediumCanonicalBlock & TranslationPairCandidate,
    mergePair: (current, next) => mergeTranslationPair(current, next) as MediumCanonicalBlock
  });
}

function extractMediumCodeBlockContent(blockNode: Element): { text: string; html?: string } {
  const codeElement = blockNode.matches("code, pre") ? blockNode : blockNode.querySelector("code, pre");
  if (!codeElement) {
    return {
      text: normalizeVisibleText(extractTextWithBreaks(blockNode))
    };
  }

  const text = normalizeVisibleText(extractTextWithBreaks(codeElement));
  const html = Array.from(codeElement.childNodes)
    .map((child) => serializeCodeNode(child, { resolveStyle: buildSafeComputedCodeStyle }))
    .join("")
    .trim();

  return {
    text,
    html: html || undefined
  };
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
      if (!code.text) {
        continue;
      }

      blocks.push({
        kind: "code",
        text: code.text,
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
  return doc.blocks
    .filter((block): block is Extract<MediumCanonicalBlock, { kind: "figure" }> => block.kind === "figure")
    .map((block) => block.src)
    .filter((src, index, items) => items.indexOf(src) === index);
}

export const mediumSiteExtractor: SiteExtractor<MediumExtractionModel> = {
  id: "medium",
  priority: 200,
  fallbackIds: ["generic"],
  match: (context) => isMediumUrl(context.url),
  extract: ({ doc, url }) => {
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
      titleHtml: titleRich?.html,
      titleTranslationText: titleRich?.translationText,
      titleTranslationHtml: titleRich?.translationHtml,
      subtitle: subtitleRich?.text || undefined,
      subtitleHtml: subtitleRich?.html,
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

    return {
      ok: true,
      data: {
        model: { canonical },
        sourceUrl: url,
        title: canonical.title,
        byline: canonical.author.name,
        excerpt: canonical.subtitle,
        siteName: "Medium",
        lang: doc.documentElement.lang || undefined,
        publishedTime: canonical.author.publishedTime,
        textContent,
        imageUrls,
        extractorId: "medium-v1",
        layoutHint: "site-medium",
        warnings: canonical.warnings,
        minTextLength: 120
      }
    };
  },
  render: (artifact) => renderMediumCanonicalDoc(artifact.model.canonical),
  cleanPolicy: () => MEDIUM_POST_PROCESS_POLICY
};
