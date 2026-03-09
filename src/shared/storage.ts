import type { ExportAppearanceSettings, ExtractedArticle } from "./types";

const KEY_PREFIX = "article:";
const SETTINGS_KEY = "exportAppearanceSettings";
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

export async function saveArticle(article: ExtractedArticle): Promise<void> {
  const key = makeKey(article.sessionId);
  await storageArea().set({ [key]: article });
}

export async function getArticle(sessionId: string): Promise<ExtractedArticle | undefined> {
  const key = makeKey(sessionId);
  const data = await storageArea().get(key);
  return data[key] as ExtractedArticle | undefined;
}

export async function deleteArticle(sessionId: string): Promise<void> {
  const key = makeKey(sessionId);
  await storageArea().remove(key);
}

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
