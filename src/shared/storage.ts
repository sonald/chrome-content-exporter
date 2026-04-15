import {
  dedupeRemovalRuleDrafts,
  listRemovalSelectorsForUrl,
  normalizeRemovalRule
} from "./custom-removal-rules";
import type {
  CustomRemovalRule,
  CustomRemovalRuleDraft,
  ExportAppearanceSettings,
  ExtractedArticle
} from "./types";

const KEY_PREFIX = "article:";
const READER_TAB_KEY_PREFIX = "reader-tab:";
const SETTINGS_KEY = "exportAppearanceSettings";
const CUSTOM_REMOVAL_RULES_KEY = "customRemovalRules";
const MAX_SESSION_ARTICLES = 8;
const SESSION_ARTICLE_TTL_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_EXPORT_APPEARANCE_SETTINGS: ExportAppearanceSettings = {
  readerFontScale: 100,
  printFontScale: 100,
  printMarginMm: 9
};

function storageArea(): chrome.storage.StorageArea {
  if (chrome.storage.session) {
    return chrome.storage.session;
  }

  return chrome.storage.local;
}

function settingsArea(): chrome.storage.StorageArea {
  if (chrome.storage.sync) {
    return chrome.storage.sync;
  }

  return chrome.storage.local;
}

function makeKey(sessionId: string): string {
  return `${KEY_PREFIX}${sessionId}`;
}

function makeReaderTabKey(tabId: number): string {
  return `${READER_TAB_KEY_PREFIX}${tabId}`;
}

function isArticleKey(key: string): boolean {
  return key.startsWith(KEY_PREFIX);
}

function isExpiredArticle(article: ExtractedArticle, now = Date.now()): boolean {
  return now - article.createdAt > SESSION_ARTICLE_TTL_MS;
}

function isExtractedArticle(value: unknown): value is ExtractedArticle {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<ExtractedArticle>;
  return (
    typeof candidate.sessionId === "string" &&
    typeof candidate.contentHtml === "string" &&
    typeof candidate.createdAt === "number"
  );
}

async function pruneStoredArticles(now = Date.now()): Promise<void> {
  const data = await storageArea().get(null);
  const articles = Object.entries(data)
    .filter(([key, value]) => isArticleKey(key) && isExtractedArticle(value))
    .map(([key, value]) => ({ key, article: value }));

  const expiredKeys = articles
    .filter(({ article }) => isExpiredArticle(article, now))
    .map(({ key }) => key);

  const activeArticles = articles
    .filter(({ article }) => !isExpiredArticle(article, now))
    .sort((left, right) => right.article.createdAt - left.article.createdAt);
  const overflowKeys = activeArticles
    .slice(MAX_SESSION_ARTICLES)
    .map(({ key }) => key);

  const keysToRemove = [...new Set([...expiredKeys, ...overflowKeys])];
  if (keysToRemove.length > 0) {
    await storageArea().remove(keysToRemove);
  }
}

export async function saveArticle(article: ExtractedArticle): Promise<void> {
  const key = makeKey(article.sessionId);
  await storageArea().set({ [key]: article });
  await pruneStoredArticles();
}

export async function getArticle(sessionId: string): Promise<ExtractedArticle | undefined> {
  const key = makeKey(sessionId);
  const data = await storageArea().get(key);
  const article = data[key];
  if (!isExtractedArticle(article)) {
    return undefined;
  }

  if (isExpiredArticle(article)) {
    await storageArea().remove(key);
    return undefined;
  }

  return article;
}

export async function deleteArticle(sessionId: string): Promise<void> {
  const key = makeKey(sessionId);
  await storageArea().remove(key);
}

export async function saveReaderTabSession(tabId: number, sessionId: string): Promise<void> {
  await storageArea().set({
    [makeReaderTabKey(tabId)]: sessionId
  });
}

export async function getReaderTabSession(tabId: number): Promise<string | undefined> {
  const data = await storageArea().get(makeReaderTabKey(tabId));
  const value = data[makeReaderTabKey(tabId)];
  return typeof value === "string" ? value : undefined;
}

export async function deleteReaderTabSession(tabId: number): Promise<void> {
  await storageArea().remove(makeReaderTabKey(tabId));
}

export { pruneStoredArticles };

export const SESSION_ARTICLE_CACHE_POLICY = {
  maxEntries: MAX_SESSION_ARTICLES,
  ttlMs: SESSION_ARTICLE_TTL_MS
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeSettings(input: Partial<ExportAppearanceSettings> | undefined): ExportAppearanceSettings {
  return {
    readerFontScale: clamp(normalizeNumber(input?.readerFontScale, DEFAULT_EXPORT_APPEARANCE_SETTINGS.readerFontScale), 80, 160),
    printFontScale: clamp(normalizeNumber(input?.printFontScale, DEFAULT_EXPORT_APPEARANCE_SETTINGS.printFontScale), 80, 160),
    printMarginMm: clamp(normalizeNumber(input?.printMarginMm, DEFAULT_EXPORT_APPEARANCE_SETTINGS.printMarginMm), 4, 18)
  };
}

export async function getExportAppearanceSettings(): Promise<ExportAppearanceSettings> {
  const data = await settingsArea().get(SETTINGS_KEY);
  return normalizeSettings(data[SETTINGS_KEY] as Partial<ExportAppearanceSettings> | undefined);
}

export async function saveExportAppearanceSettings(settings: Partial<ExportAppearanceSettings>): Promise<ExportAppearanceSettings> {
  const normalized = normalizeSettings(settings);
  await settingsArea().set({
    [SETTINGS_KEY]: normalized
  });
  return normalized;
}

function isCustomRemovalRule(value: unknown): value is CustomRemovalRule {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<CustomRemovalRule>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.createdAt === "number" &&
    typeof candidate.selector === "string" &&
    typeof candidate.sourceUrlSample === "string" &&
    !!candidate.scope &&
    typeof candidate.scope.hostname === "string" &&
    typeof candidate.scope.pathnamePrefix === "string"
  );
}

function makeCustomRuleId(): string {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listCustomRemovalRules(): Promise<CustomRemovalRule[]> {
  const data = await settingsArea().get(CUSTOM_REMOVAL_RULES_KEY);
  const rawRules = Array.isArray(data[CUSTOM_REMOVAL_RULES_KEY]) ? data[CUSTOM_REMOVAL_RULES_KEY] : [];

  return rawRules
    .filter(isCustomRemovalRule)
    .map((rule) => normalizeRemovalRule(rule))
    .sort((left, right) => right.createdAt - left.createdAt);
}

export async function saveCustomRemovalRules(drafts: CustomRemovalRuleDraft[]): Promise<CustomRemovalRule[]> {
  const normalizedDrafts = dedupeRemovalRuleDrafts(drafts);
  if (normalizedDrafts.length === 0) {
    return listCustomRemovalRules();
  }

  const existingRules = await listCustomRemovalRules();
  const existingKeys = new Set(
    existingRules.map((rule) => `${rule.scope.hostname}|${rule.scope.pathnamePrefix}|${rule.selector}`)
  );
  const rulesToAppend: CustomRemovalRule[] = [];

  for (const draft of normalizedDrafts) {
    const key = `${draft.scope.hostname}|${draft.scope.pathnamePrefix}|${draft.selector}`;
    if (existingKeys.has(key)) {
      continue;
    }

    existingKeys.add(key);
    rulesToAppend.push({
      ...draft,
      id: makeCustomRuleId(),
      createdAt: Date.now()
    });
  }

  const nextRules = [...existingRules, ...rulesToAppend].sort((left, right) => right.createdAt - left.createdAt);
  await settingsArea().set({
    [CUSTOM_REMOVAL_RULES_KEY]: nextRules
  });
  return nextRules;
}

export async function deleteCustomRemovalRule(ruleId: string): Promise<CustomRemovalRule[]> {
  const rules = await listCustomRemovalRules();
  const nextRules = rules.filter((rule) => rule.id !== ruleId);
  await settingsArea().set({
    [CUSTOM_REMOVAL_RULES_KEY]: nextRules
  });
  return nextRules;
}

export async function getCustomRemovalSelectorsForUrl(url: string): Promise<string[]> {
  const rules = await listCustomRemovalRules();
  return listRemovalSelectorsForUrl(rules, url);
}
