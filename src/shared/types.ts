export type ExportFormat = "print-pdf" | "image-pdf" | "epub-offline" | "long-image";
export type ExtractorId = "generic" | "x-status-v2" | "x-article-v2" | "medium-v1";
export type LayoutHint = "default" | "site-arxiv" | "site-x-v2" | "site-medium" | "site-generic-dominant";

export interface ExportAppearanceSettings {
  readerFontScale: number;
  printFontScale: number;
  printMarginMm: number;
}

export interface CustomRemovalRuleScope {
  hostname: string;
  pathnamePrefix: string;
}

export interface CustomRemovalRuleMatchContext {
  url: string;
  hostname: string;
  pathname: string;
}

export interface CustomRemovalRuleDraft {
  scope: CustomRemovalRuleScope;
  selector: string;
  sourceUrlSample: string;
  label?: string;
  detectedText?: string;
}

export interface CustomRemovalRule extends CustomRemovalRuleDraft {
  id: string;
  createdAt: number;
}

export interface RepairSessionState {
  selectedCount: number;
  persistableCount: number;
}

export interface ExtractionRulePayload {
  temporarySelectors?: string[];
  persistRules?: CustomRemovalRuleDraft[];
}

export interface ExtractedArticle {
  sessionId: string;
  sourceUrl: string;
  title: string;
  byline?: string;
  excerpt?: string;
  siteName?: string;
  lang?: string;
  publishedTime?: string;
  contentHtml: string;
  textContent: string;
  imageUrls: string[];
  extractorId?: ExtractorId;
  layoutHint?: LayoutHint;
  warnings: string[];
  createdAt: number;
}

export interface RuntimeMessage {
  type:
    | "EXTRACT_ACTIVE_TAB"
    | "EXTRACT_ACTIVE_TAB_WITH_RULES"
    | "GET_SESSION_ARTICLE"
    | "DELETE_SESSION_ARTICLE"
    | "ENTER_REPAIR_MODE"
    | "EXIT_REPAIR_MODE"
    | "LIST_CUSTOM_RULES"
    | "DELETE_CUSTOM_RULE";
  payload?: {
    sessionId?: string;
    ruleId?: string;
    temporarySelectors?: string[];
    persistRules?: CustomRemovalRuleDraft[];
  };
}

export interface ExportResult {
  ok: boolean;
  fileName?: string;
  warning?: string;
  error?: string;
}

export interface RuntimeResponse<T = unknown> {
  ok: boolean;
  data?: T;
  warning?: string;
  error?: string;
}

export interface RawExtractedArticle {
  sourceUrl: string;
  title: string;
  byline?: string;
  excerpt?: string;
  siteName?: string;
  lang?: string;
  publishedTime?: string;
  contentHtml: string;
  textContent: string;
  imageUrls: string[];
  extractorId?: ExtractorId;
  layoutHint?: LayoutHint;
  warnings: string[];
}

export interface ExtractActiveTabData {
  sessionId: string;
  warning?: string;
}

export interface CustomRemovalRulesData {
  rules: CustomRemovalRule[];
}

export interface SessionArticleData {
  article: ExtractedArticle;
}

export const CONTENT_EXTRACT_MESSAGE = "__EXTRACT_MAIN_CONTENT__";
export const CONTENT_EXTRACT_BRIDGE_READY_MESSAGE = "__CONTENT_EXTRACT_BRIDGE_READY__";
export const CONTENT_REPAIR_MODE_MESSAGE = "__CONTENT_REPAIR_MODE__";
