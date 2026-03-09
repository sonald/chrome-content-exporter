import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_EXPORT_APPEARANCE_SETTINGS,
  getExportAppearanceSettings,
  saveExportAppearanceSettings
} from "../shared/storage";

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
});
