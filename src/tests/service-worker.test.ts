import { beforeEach, describe, expect, it, vi } from "vitest";

type Store = Record<string, unknown>;
type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
) => boolean | void;
type TabRemovedListener = (tabId: number, removeInfo: chrome.tabs.TabRemoveInfo) => void;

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

function flushBackgroundTasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("service worker lifecycle", () => {
  let sessionStore: Store;
  let runtimeMessageListener: RuntimeMessageListener | undefined;
  let tabRemovedListener: TabRemovedListener | undefined;
  let sendMessageMock: ReturnType<typeof vi.fn>;
  let executeScriptMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    sessionStore = {};
    runtimeMessageListener = undefined;
    tabRemovedListener = undefined;
    sendMessageMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        sourceUrl: "https://example.com/post",
        title: "Demo",
        contentHtml: "<p>demo</p>",
        textContent: "demo",
        imageUrls: [],
        warnings: []
      }
    });
    executeScriptMock = vi.fn().mockResolvedValue(undefined);

    (globalThis as unknown as { chrome: typeof chrome }).chrome = {
      runtime: {
        getURL: (path: string) => `chrome-extension://test/${path}`,
        onMessage: {
          addListener: (listener: RuntimeMessageListener) => {
            runtimeMessageListener = listener;
          }
        }
      },
      commands: {
        onCommand: {
          addListener: vi.fn()
        }
      },
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 1, url: "https://example.com/post" }]),
        sendMessage: sendMessageMock,
        create: vi.fn().mockResolvedValue({ id: 42 }),
        onRemoved: {
          addListener: (listener: TabRemovedListener) => {
            tabRemovedListener = listener;
          }
        }
      },
      scripting: {
        executeScript: executeScriptMock
      },
      storage: {
        session: createStorageArea(sessionStore),
        local: createStorageArea({})
      }
    } as typeof chrome;

    await import("../background/service-worker");
  });

  it("deletes the mapped session when the reader tab closes", async () => {
    const sendResponse = vi.fn();

    runtimeMessageListener?.({ type: "EXTRACT_ACTIVE_TAB" }, {} as chrome.runtime.MessageSender, sendResponse);
    await flushBackgroundTasks();

    const response = sendResponse.mock.calls[0]?.[0] as {
      ok: boolean;
      data?: { sessionId: string };
    };
    expect(response.ok).toBe(true);
    const sessionId = response.data?.sessionId;
    expect(sessionId).toBeTruthy();
    expect(sessionStore[`article:${sessionId}`]).toBeTruthy();
    expect(sessionStore["reader-tab:42"]).toBe(sessionId);

    tabRemovedListener?.(42, { isWindowClosing: false, windowId: 1 });
    await flushBackgroundTasks();

    expect(sessionStore[`article:${sessionId}`]).toBeUndefined();
    expect(sessionStore["reader-tab:42"]).toBeUndefined();
  });

  it("does not delete the session for an unrelated tab removal", async () => {
    const sendResponse = vi.fn();

    runtimeMessageListener?.({ type: "EXTRACT_ACTIVE_TAB" }, {} as chrome.runtime.MessageSender, sendResponse);
    await flushBackgroundTasks();

    const response = sendResponse.mock.calls[0]?.[0] as {
      ok: boolean;
      data?: { sessionId: string };
    };
    const sessionId = response.data?.sessionId ?? "";

    tabRemovedListener?.(99, { isWindowClosing: false, windowId: 1 });
    await flushBackgroundTasks();

    expect(sessionStore[`article:${sessionId}`]).toBeTruthy();
    expect(sessionStore["reader-tab:42"]).toBe(sessionId);
  });

  it("injects the content script when the tab has no receiving end", async () => {
    const sendResponse = vi.fn();
    sendMessageMock
      .mockRejectedValueOnce(new Error("Could not establish connection. Receiving end does not exist."))
      .mockResolvedValueOnce({
        ok: true,
        data: {
          sourceUrl: "https://example.com/post",
          title: "Recovered",
          contentHtml: "<p>recovered</p>",
          textContent: "recovered",
          imageUrls: [],
          warnings: []
        }
      });

    runtimeMessageListener?.({ type: "EXTRACT_ACTIVE_TAB" }, {} as chrome.runtime.MessageSender, sendResponse);
    await flushBackgroundTasks();

    expect(executeScriptMock).toHaveBeenCalledOnce();
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
    expect(sendResponse.mock.calls[0]?.[0]).toMatchObject({
      ok: true,
      data: { sessionId: expect.any(String) }
    });
  });
});
