import { Readability } from "@mozilla/readability";
import type { RuntimeResponse } from "../shared/types";
import {
  DEFAULT_POST_PROCESS_POLICY,
  OPENAI_POST_PROCESS_POLICY,
  type PostProcessPolicy
} from "./clean-html";
import { getMetaContent, MIN_TEXT_LENGTH, pickBaseUrlForNormalization } from "./extract-helpers";
import type { ExtractionContext, ExtractorArtifact, SiteExtractor } from "./extractor-contracts";
import { extractWithSiteAdapters } from "./site-adapters";

interface GenericExtractionModel {
  rawHtml: string;
}

function isOpenAiUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "openai.com" || host.endsWith(".openai.com");
  } catch {
    return false;
  }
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

export function extractGenericArtifact(
  context: ExtractionContext,
  extraWarnings: string[] = []
): RuntimeResponse<ExtractorArtifact<GenericExtractionModel>> {
  const { doc, url } = context;
  const warnings: string[] = [...extraWarnings];
  let title: string | undefined;
  let byline: string | undefined;
  let excerpt: string | undefined;
  let siteName: string | undefined;
  let publishedTime: string | undefined;
  let rawHtml = "";
  let layoutHint: ExtractorArtifact<GenericExtractionModel>["layoutHint"] = "default";

  const adapterResult = extractWithSiteAdapters(doc, url);
  if (adapterResult) {
    title = adapterResult.title;
    byline = adapterResult.byline;
    siteName = adapterResult.siteName;
    publishedTime = adapterResult.publishedTime;
    warnings.push(...adapterResult.warnings);
    rawHtml = adapterResult.contentElement.innerHTML;
    if (adapterResult.layoutHint) {
      layoutHint = adapterResult.layoutHint;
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

  return {
    ok: true,
    data: {
      model: { rawHtml },
      sourceUrl: url,
      title: title ?? doc.title ?? "Untitled",
      byline,
      excerpt,
      siteName,
      lang: doc.documentElement.lang || undefined,
      publishedTime: publishedTime ?? getMetaContent(doc, [
        "meta[property='article:published_time']",
        "meta[name='pubdate']",
        "meta[name='date']",
        "meta[itemprop='datePublished']"
      ]),
      extractorId: "generic",
      layoutHint,
      warnings,
      minTextLength: MIN_TEXT_LENGTH,
      baseUrl: pickBaseUrlForNormalization(doc, url)
    }
  };
}

export const genericSiteExtractor: SiteExtractor<GenericExtractionModel> = {
  id: "generic",
  priority: 100,
  match: () => true,
  extract: (context) => extractGenericArtifact(context),
  render: (artifact) => artifact.model.rawHtml,
  cleanPolicy: (_artifact, context): PostProcessPolicy =>
    isOpenAiUrl(context.url) ? OPENAI_POST_PROCESS_POLICY : DEFAULT_POST_PROCESS_POLICY
};
