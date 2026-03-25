import type { LayoutHint, RawExtractedArticle, RuntimeResponse } from "../shared/types";
import type { CleanedHtml, PostProcessPolicy } from "./clean-html";

export interface ExtractionContext {
  doc: Document;
  url: string;
}

export interface RetryPolicy {
  attempts: number;
  delayMs: number;
  shouldRetry: (result: RuntimeResponse<RawExtractedArticle>) => boolean;
}

export interface ExtractorArtifact<TModel> {
  model: TModel;
  sourceUrl: string;
  title: string;
  byline?: string;
  excerpt?: string;
  siteName?: string;
  lang?: string;
  publishedTime?: string;
  extractorId?: RawExtractedArticle["extractorId"];
  layoutHint?: LayoutHint;
  warnings: string[];
  minTextLength?: number;
  baseUrl?: string;
  textContent?: string;
  imageUrls?: string[];
}

export interface SiteExtractor<TModel = unknown> {
  id: string;
  priority: number;
  fallbackIds?: string[];
  match: (context: ExtractionContext) => boolean;
  extract: (context: ExtractionContext) => RuntimeResponse<ExtractorArtifact<TModel>>;
  render: (artifact: ExtractorArtifact<TModel>, context: ExtractionContext) => string;
  cleanPolicy: (artifact: ExtractorArtifact<TModel>, context: ExtractionContext) => PostProcessPolicy;
  finalize?: (
    artifact: ExtractorArtifact<TModel>,
    cleaned: CleanedHtml,
    context: ExtractionContext
  ) => RawExtractedArticle;
  retryPolicy?: RetryPolicy;
}
