import type { ExtractedArticle } from "./types";

const KEY_PREFIX = "article:";

function storageArea(): chrome.storage.StorageArea {
  if (chrome.storage.session) {
    return chrome.storage.session;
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
