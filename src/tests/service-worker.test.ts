import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_EXTRACT_BRIDGE_READY_MESSAGE,
  CONTENT_EXTRACT_MESSAGE,
  CONTENT_REPAIR_MODE_MESSAGE
} from "../shared/types";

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

function waitForResponse(
  listener: RuntimeMessageListener | undefined,
  message: unknown,
  sender: chrome.runtime.MessageSender = {} as chrome.runtime.MessageSender
): Promise<unknown> {
  return new Promise((resolve) => {
    listener?.(message, sender, (response?: unknown) => resolve(response));
  });
}

describe("service worker lifecycle", () => {
  let sessionStore: Store;
  let syncStore: Store;
  let runtimeMessageListener: RuntimeMessageListener | undefined;
  let tabRemovedListener: TabRemovedListener | undefined;
  let sendMessageMock: ReturnType<typeof vi.fn>;
  let executeScriptMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    sessionStore = {};
    syncStore = {};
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
        sync: createStorageArea(syncStore),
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
    let injected = false;
    executeScriptMock.mockImplementation(async () => {
      injected = true;
    });
    sendMessageMock.mockImplementation(async (_tabId: number, message: { type?: string }) => {
      if (message.type === CONTENT_EXTRACT_MESSAGE && !injected) {
        throw new Error("Could not establish connection. Receiving end does not exist.");
      }

      if (message.type === CONTENT_EXTRACT_BRIDGE_READY_MESSAGE) {
        if (!injected) {
          throw new Error("Could not establish connection. Receiving end does not exist.");
        }

        return { ok: true };
      }

      return {
        ok: true,
        data: {
          sourceUrl: "https://example.com/post",
          title: "Recovered",
          contentHtml: "<p>recovered</p>",
          textContent: "recovered",
          imageUrls: [],
          warnings: []
        }
      };
    });

    runtimeMessageListener?.({ type: "EXTRACT_ACTIVE_TAB" }, {} as chrome.runtime.MessageSender, sendResponse);
    await new Promise((resolve) => setTimeout(resolve, 700));
    await flushBackgroundTasks();

    expect(executeScriptMock).toHaveBeenCalledOnce();
    expect(sendMessageMock).toHaveBeenCalledTimes(7);
    expect(sendResponse.mock.calls[0]?.[0]).toMatchObject({
      ok: true,
      data: { sessionId: expect.any(String) }
    });
  });

  it("returns a clear error when the injected content bridge never becomes ready", async () => {
    sendMessageMock.mockImplementation(async (_tabId: number, message: { type?: string }) => {
      if (message.type === CONTENT_EXTRACT_MESSAGE) {
        throw new Error("Could not establish connection. Receiving end does not exist.");
      }

      if (message.type === CONTENT_EXTRACT_BRIDGE_READY_MESSAGE) {
        throw new Error("Could not establish connection. Receiving end does not exist.");
      }

      return { ok: false };
    });

    const response = await waitForResponse(runtimeMessageListener, {
      type: "EXTRACT_ACTIVE_TAB"
    });

    expect(executeScriptMock).toHaveBeenCalledOnce();
    expect(response).toMatchObject({
      ok: false,
      error: "页面内容脚本注入失败：内容脚本注入后未完成初始化。"
    });
  });

  it("enters repair mode on the active tab", async () => {
    sendMessageMock.mockImplementation(async (_tabId: number, message: { type?: string }) => {
      if (message.type === CONTENT_EXTRACT_BRIDGE_READY_MESSAGE) {
        return { ok: true };
      }

      if (message.type === CONTENT_REPAIR_MODE_MESSAGE) {
        return { ok: true };
      }

      return { ok: false };
    });

    const response = await waitForResponse(runtimeMessageListener, {
      type: "ENTER_REPAIR_MODE"
    });

    expect(response).toEqual({ ok: true });
    expect(sendMessageMock).toHaveBeenCalledWith(1, {
      type: CONTENT_REPAIR_MODE_MESSAGE,
      payload: { action: "enter" }
    });
  });

  it("saves persistable repair rules and extracts with both saved and temporary selectors", async () => {
    sendMessageMock.mockImplementation(async (_tabId: number, message: { type?: string; payload?: { temporarySelectors?: string[] } }) => {
      if (message.type === CONTENT_EXTRACT_BRIDGE_READY_MESSAGE) {
        return { ok: true };
      }

      if (message.type === CONTENT_EXTRACT_MESSAGE) {
        expect(message.payload?.temporarySelectors).toEqual([
          "aside.related",
          '[data-content-exporter-repair-id="1"]'
        ]);

        return {
          ok: true,
          data: {
            sourceUrl: "https://example.com/post",
            title: "Patched",
            contentHtml: "<p>patched</p>",
            textContent: "patched",
            imageUrls: [],
            warnings: []
          }
        };
      }

      return { ok: false };
    });

    syncStore.customRemovalRules = [
      {
        id: "existing-rule",
        createdAt: 1,
        scope: { hostname: "example.com", pathnamePrefix: "/" },
        selector: "aside.related",
        sourceUrlSample: "https://example.com/post"
      }
    ];

    const response = await waitForResponse(
      runtimeMessageListener,
      {
        type: "EXTRACT_ACTIVE_TAB_WITH_RULES",
        payload: {
          temporarySelectors: ['[data-content-exporter-repair-id="1"]'],
          persistRules: [
            {
              scope: { hostname: "example.com", pathnamePrefix: "/blog" },
              selector: "nav.toc",
              sourceUrlSample: "https://example.com/blog/post"
            }
          ]
        }
      },
      {
        tab: { id: 1, url: "https://example.com/post" }
      } as chrome.runtime.MessageSender
    );

    expect(response).toMatchObject({
      ok: true,
      data: { sessionId: expect.any(String) }
    });
    expect(Array.isArray(syncStore.customRemovalRules)).toBe(true);
    expect((syncStore.customRemovalRules as Array<{ selector: string }>).map((rule) => rule.selector)).toContain("nav.toc");
  });
});
