import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EXPORT_APPEARANCE_SETTINGS,
  SESSION_ARTICLE_CACHE_POLICY,
  deleteCustomRemovalRule,
  deleteArticle,
  getCustomRemovalSelectorsForUrl,
  getExportAppearanceSettings,
  getArticle,
  listCustomRemovalRules,
  pruneStoredArticles,
  saveArticle,
  saveCustomRemovalRules,
  saveExportAppearanceSettings
} from "../shared/storage";
import type { ExtractedArticle } from "../shared/types";

type Store = Record<string, unknown>;

function createStorageArea(store: Store): chrome.storage.StorageArea {
  return {
    async get(keys?: string | string[] | object | null): Promise<Record<string, unknown>> {
      if (!keys) {
        return { ...store };
      }

      if (typeof keys === "string") {
        return { [keys]: store[keys] };
      }

      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map((key) => [key, store[key]]));
      }

      return Object.fromEntries(Object.keys(keys).map((key) => [key, store[key] ?? (keys as Record<string, unknown>)[key]]));
    },
    async set(items: object): Promise<void> {
      Object.assign(store, items);
    },
    async remove(keys: string | string[]): Promise<void> {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        delete store[key];
      }
    }
  } as chrome.storage.StorageArea;
}

describe("storage settings", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const syncStore: Store = {};
    const localStore: Store = {};
    (globalThis as unknown as { chrome: typeof chrome }).chrome = {
      storage: {
        sync: createStorageArea(syncStore),
        local: createStorageArea(localStore)
      }
    } as typeof chrome;
  });

  it("returns defaults when settings are missing", async () => {
    await expect(getExportAppearanceSettings()).resolves.toEqual(DEFAULT_EXPORT_APPEARANCE_SETTINGS);
  });

  it("normalizes and persists appearance settings", async () => {
    const saved = await saveExportAppearanceSettings({
      readerFontScale: 200,
      printFontScale: 10,
      printMarginMm: 2
    });

    expect(saved).toEqual({
      readerFontScale: 160,
      printFontScale: 80,
      printMarginMm: 4
    });

    await expect(getExportAppearanceSettings()).resolves.toEqual(saved);
  });

  it("persists and matches custom removal rules by site path scope", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    await saveCustomRemovalRules([
      {
        scope: { hostname: "Example.com", pathnamePrefix: "/blog/ai-post" },
        selector: "aside.related",
        sourceUrlSample: "https://example.com/blog/ai-post",
        detectedText: "相关推荐"
      },
      {
        scope: { hostname: "example.com", pathnamePrefix: "/blog/ai-post" },
        selector: "aside.related",
        sourceUrlSample: "https://example.com/blog/ai-post"
      },
      {
        scope: { hostname: "example.com", pathnamePrefix: "/" },
        selector: "nav.toc",
        sourceUrlSample: "https://example.com/docs/intro"
      }
    ]);

    const rules = await listCustomRemovalRules();
    expect(rules).toHaveLength(2);
    expect(rules[0]?.selector).toBe("aside.related");
    await expect(getCustomRemovalSelectorsForUrl("https://example.com/blog/ai-post/part-2")).resolves.toEqual([
      "aside.related",
      "nav.toc"
    ]);
    await expect(getCustomRemovalSelectorsForUrl("https://example.com/other-page")).resolves.toEqual(["nav.toc"]);
  });

  it("deletes a custom removal rule explicitly", async () => {
    const saved = await saveCustomRemovalRules([
      {
        scope: { hostname: "example.com", pathnamePrefix: "/blog" },
        selector: "nav.toc",
        sourceUrlSample: "https://example.com/blog/post"
      }
    ]);

    expect(saved).toHaveLength(1);
    const remaining = await deleteCustomRemovalRule(saved[0]?.id ?? "");
    expect(remaining).toHaveLength(0);
  });

  it("deletes a session article explicitly", async () => {
    const article: ExtractedArticle = {
      sessionId: "demo-session",
      sourceUrl: "https://example.com/post",
      title: "Demo",
      contentHtml: "<p>demo</p>",
      textContent: "demo",
      imageUrls: [],
      warnings: [],
      createdAt: Date.now()
    };

    await saveArticle(article);
    await expect(getArticle(article.sessionId)).resolves.toEqual(article);

    await deleteArticle(article.sessionId);
    await expect(getArticle(article.sessionId)).resolves.toBeUndefined();
  });

  it("prunes expired and overflow session articles on save", async () => {
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);

    const totalArticles = SESSION_ARTICLE_CACHE_POLICY.maxEntries + 2;
    for (let index = 0; index < totalArticles; index += 1) {
      await saveArticle({
        sessionId: `recent-${index}`,
        sourceUrl: `https://example.com/${index}`,
        title: `Recent ${index}`,
        contentHtml: `<p>${index}</p>`,
        textContent: String(index),
        imageUrls: [],
        warnings: [],
        createdAt: now - index * 1_000
      });
    }

    await saveArticle({
      sessionId: "expired",
      sourceUrl: "https://example.com/expired",
      title: "Expired",
      contentHtml: "<p>expired</p>",
      textContent: "expired",
      imageUrls: [],
      warnings: [],
      createdAt: now - SESSION_ARTICLE_CACHE_POLICY.ttlMs - 1_000
    });

    await saveArticle({
      sessionId: "latest",
      sourceUrl: "https://example.com/latest",
      title: "Latest",
      contentHtml: "<p>latest</p>",
      textContent: "latest",
      imageUrls: [],
      warnings: [],
      createdAt: now
    });

    await expect(getArticle("expired")).resolves.toBeUndefined();
    await expect(getArticle("recent-7")).resolves.toBeUndefined();
    await expect(getArticle("recent-8")).resolves.toBeUndefined();
    await expect(getArticle("recent-9")).resolves.toBeUndefined();
    await expect(getArticle("latest")).resolves.toMatchObject({ sessionId: "latest" });
    await expect(getArticle("recent-0")).resolves.toMatchObject({ sessionId: "recent-0" });
  });

  it("drops expired article on read", async () => {
    const now = 1_900_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);

    await saveArticle({
      sessionId: "stale-on-read",
      sourceUrl: "https://example.com/stale",
      title: "Stale",
      contentHtml: "<p>stale</p>",
      textContent: "stale",
      imageUrls: [],
      warnings: [],
      createdAt: now - SESSION_ARTICLE_CACHE_POLICY.ttlMs - 1_000
    });

    await expect(getArticle("stale-on-read")).resolves.toBeUndefined();
  });

  it("prunes expired article explicitly", async () => {
    const now = 2_000_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);

    await saveArticle({
      sessionId: "startup-prune",
      sourceUrl: "https://example.com/startup",
      title: "Startup prune",
      contentHtml: "<p>startup</p>",
      textContent: "startup",
      imageUrls: [],
      warnings: [],
      createdAt: now - SESSION_ARTICLE_CACHE_POLICY.ttlMs - 1_000
    });

    await pruneStoredArticles();

    await expect(getArticle("startup-prune")).resolves.toBeUndefined();
  });
});
