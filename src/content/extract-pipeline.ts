import type { ExtractionRulePayload, RawExtractedArticle, RuntimeResponse } from "../shared/types";
import { cleanAndNormalizeHtml } from "./clean-html";
import type { ExtractorArtifact, ExtractionContext, SiteExtractor } from "./extractor-contracts";
import { SiteExtractorRegistry } from "./extractor-registry";
import { waitFor } from "./extract-helpers";
import { genericSiteExtractor } from "./generic-site-extractor";
import { mediumSiteExtractor } from "./medium-site-extractor";
import { xSiteExtractor } from "./x-site-extractor";

const registry = new SiteExtractorRegistry([xSiteExtractor, mediumSiteExtractor, genericSiteExtractor]);

function cloneDocumentForExtraction(doc: Document, selectors: string[]): Document {
  const clone = doc.cloneNode(true) as Document;
  if (selectors.length === 0) {
    return clone;
  }

  for (const selector of selectors) {
    try {
      clone.querySelectorAll(selector).forEach((node) => node.remove());
    } catch {
      // Ignore malformed selectors so one unstable temporary rule does not break extraction.
    }
  }

  return clone;
}

function fallbackWarningFor(extractorId: string): string | null {
  if (extractorId === "medium") {
    return "Medium 专用提取未命中，已回退到通用提取。";
  }

  return null;
}

function finalizeExtractorResponse<TModel>(
  extractor: SiteExtractor<TModel>,
  artifact: ExtractorArtifact<TModel>,
  context: ExtractionContext
): RuntimeResponse<RawExtractedArticle> {
  const rendered = extractor.render(artifact, context);
  const cleaned = cleanAndNormalizeHtml(rendered, artifact.baseUrl ?? context.url, {
    minTextLength: artifact.minTextLength,
    policy: extractor.cleanPolicy(artifact, context)
  });

  const raw = extractor.finalize
    ? extractor.finalize(artifact, cleaned, context)
    : {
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

  const warning = artifact.minTextLength && raw.textContent.length < artifact.minTextLength
    ? "正文可能不完整，建议同时尝试浏览器原生打印。"
    : undefined;

  return {
    ok: true,
    data: raw,
    warning
  };
}

function executeExtractorWithFallbacks(
  extractor: SiteExtractor,
  context: ExtractionContext,
  inheritedWarnings: string[] = []
): RuntimeResponse<RawExtractedArticle> {
  const result = extractor.extract(context);
  if (result.ok && result.data) {
    return finalizeExtractorResponse(extractor, {
      ...result.data,
      warnings: [...inheritedWarnings, ...result.data.warnings]
    }, context);
  }

  for (const fallbackId of extractor.fallbackIds ?? []) {
    const fallbackExtractor = registry.getById(fallbackId);
    if (!fallbackExtractor) {
      continue;
    }

    const fallbackWarning = fallbackWarningFor(extractor.id);
    return executeExtractorWithFallbacks(
      fallbackExtractor,
      context,
      [...inheritedWarnings, ...(fallbackWarning ? [fallbackWarning] : [])]
    );
  }

  return result as RuntimeResponse<RawExtractedArticle>;
}

export function extractMainFromDocument(doc: Document, url: string): RuntimeResponse<RawExtractedArticle> {
  return extractMainFromDocumentWithRules(doc, url);
}

export function extractMainFromDocumentWithRules(
  doc: Document,
  url: string,
  options: ExtractionRulePayload = {}
): RuntimeResponse<RawExtractedArticle> {
  const removalSelectors = [...(options.temporarySelectors ?? [])];
  const preparedDoc = cloneDocumentForExtraction(doc, removalSelectors);
  const context: ExtractionContext = { doc: preparedDoc, url };
  const extractor = registry.resolve(context);
  if (!extractor) {
    return {
      ok: false,
      error: "无法匹配正文提取器。"
    };
  }

  return executeExtractorWithFallbacks(extractor, context);
}

export async function extractMainFromDocumentWithRetry(
  doc: Document,
  url: string,
  options: ExtractionRulePayload = {}
): Promise<RuntimeResponse<RawExtractedArticle>> {
  const removalSelectors = [...(options.temporarySelectors ?? [])];
  const preparedDoc = cloneDocumentForExtraction(doc, removalSelectors);
  const context: ExtractionContext = { doc: preparedDoc, url };
  const extractor = registry.resolve(context);
  if (!extractor) {
    return {
      ok: false,
      error: "无法匹配正文提取器。"
    };
  }

  let result = executeExtractorWithFallbacks(extractor, context);
  const retryPolicy = extractor.retryPolicy;
  if (!retryPolicy || !retryPolicy.shouldRetry(result)) {
    return result;
  }

  for (let attempt = 1; attempt < retryPolicy.attempts; attempt += 1) {
    await waitFor(retryPolicy.delayMs);
    result = executeExtractorWithFallbacks(extractor, context);
    if (!retryPolicy.shouldRetry(result)) {
      return result;
    }
  }

  return result;
}

export function listSiteExtractors(): SiteExtractor[] {
  return registry.list();
}
