import { isRuntimeMessage } from "../shared/message-bus";
import contentScriptLoaderFile from "../content/extract-main?script";
import {
  deleteCustomRemovalRule,
  deleteArticle,
  getCustomRemovalSelectorsForUrl,
  deleteReaderTabSession,
  getArticle,
  getReaderTabSession,
  listCustomRemovalRules,
  pruneStoredArticles,
  saveArticle,
  saveCustomRemovalRules,
  saveReaderTabSession
} from "../shared/storage";
import {
  CONTENT_EXTRACT_BRIDGE_READY_MESSAGE,
  CONTENT_EXTRACT_MESSAGE,
  CONTENT_REPAIR_MODE_MESSAGE,
  type CustomRemovalRulesData,
  type ExtractionRulePayload,
  type ExtractActiveTabData,
  type ExtractedArticle,
  type RawExtractedArticle,
  type RuntimeMessage,
  type RuntimeResponse,
  type SessionArticleData
} from "../shared/types";

const CONTENT_BRIDGE_READY_RETRY_DELAYS_MS = [40, 80, 160, 320];

function makeSessionId(): string {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function unsupportedReason(url: string): string | null {
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return "不支持该页面协议，仅支持 http/https 页面。";
  }

  if (url.startsWith("chrome://") || url.startsWith("chrome-extension://")) {
    return "不支持 Chrome 内置页面。";
  }

  if (/\.pdf($|[?#])/i.test(url)) {
    return "不支持浏览器内置 PDF 预览页面。";
  }

  return null;
}

async function requestContentExtraction(tabId: number): Promise<RuntimeResponse<RawExtractedArticle>> {
  return (await chrome.tabs.sendMessage(tabId, {
    type: CONTENT_EXTRACT_MESSAGE
  })) as RuntimeResponse<RawExtractedArticle>;
}

async function requestContentExtractionWithRules(
  tabId: number,
  payload: ExtractionRulePayload
): Promise<RuntimeResponse<RawExtractedArticle>> {
  return (await chrome.tabs.sendMessage(tabId, {
    type: CONTENT_EXTRACT_MESSAGE,
    payload
  })) as RuntimeResponse<RawExtractedArticle>;
}

async function requestContentBridgeReady(tabId: number): Promise<boolean> {
  const response = (await chrome.tabs.sendMessage(tabId, {
    type: CONTENT_EXTRACT_BRIDGE_READY_MESSAGE
  })) as RuntimeResponse;
  return response.ok;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureContentScriptInjected(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [contentScriptLoaderFile]
  });
}

async function waitForContentBridgeReady(tabId: number): Promise<void> {
  for (let attempt = 0; attempt <= CONTENT_BRIDGE_READY_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      if (await requestContentBridgeReady(tabId)) {
        return;
      }
    } catch {
      // Content script initialization is asynchronous after injection. Retry briefly.
    }

    const delay = CONTENT_BRIDGE_READY_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      break;
    }

    await wait(delay);
  }

  throw new Error("内容脚本注入后未完成初始化。");
}

async function ensureContentBridgeAvailable(tabId: number): Promise<void> {
  try {
    await waitForContentBridgeReady(tabId);
    return;
  } catch (error) {
    try {
      await ensureContentScriptInjected(tabId);
      await waitForContentBridgeReady(tabId);
    } catch (retryError) {
      const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
      throw new Error(`页面内容脚本注入失败：${retryMessage}`);
    }
  }
}

async function getCurrentActiveTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

async function extractTabWithRules(
  tab: chrome.tabs.Tab,
  payload: ExtractionRulePayload = {}
): Promise<RuntimeResponse<ExtractActiveTabData>> {
  if (!tab.id || !tab.url) {
    return { ok: false, error: "无法获取当前标签页。" };
  }

  const unsupported = unsupportedReason(tab.url);
  if (unsupported) {
    return { ok: false, error: unsupported };
  }

  const persistRules = payload.persistRules ?? [];
  if (persistRules.length > 0) {
    await saveCustomRemovalRules(persistRules);
  }

  const savedSelectors = await getCustomRemovalSelectorsForUrl(tab.url);
  const extractionPayload: ExtractionRulePayload = {
    temporarySelectors: [...savedSelectors, ...(payload.temporarySelectors ?? [])]
  };

  let extraction: RuntimeResponse<RawExtractedArticle>;
  try {
    await ensureContentBridgeAvailable(tab.id);
    extraction = extractionPayload.temporarySelectors && extractionPayload.temporarySelectors.length > 0
      ? await requestContentExtractionWithRules(tab.id, extractionPayload)
      : await requestContentExtraction(tab.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: message.startsWith("页面内容脚本注入失败：") ? message : `提取失败：${message}`
    };
  }

  if (!extraction.ok || !extraction.data) {
    return {
      ok: false,
      error: extraction.error ?? "提取失败。"
    };
  }

  const sessionId = makeSessionId();
  const article: ExtractedArticle = {
    ...extraction.data,
    sessionId,
    warnings: [...extraction.data.warnings],
    createdAt: Date.now()
  };

  await saveArticle(article);

  const readerUrl = new URL(chrome.runtime.getURL("src/reader/reader.html"));
  readerUrl.searchParams.set("sessionId", sessionId);
  const readerTab = await chrome.tabs.create({ url: readerUrl.toString() });
  if (typeof readerTab.id === "number") {
    await saveReaderTabSession(readerTab.id, sessionId);
  }

  return {
    ok: true,
    data: {
      sessionId,
      warning: extraction.warning
    },
    warning: extraction.warning
  };
}

async function handleExtractActiveTab(payload: ExtractionRulePayload = {}): Promise<RuntimeResponse<ExtractActiveTabData>> {
  const tab = await getCurrentActiveTab();
  if (!tab) {
    return { ok: false, error: "无法获取当前标签页。" };
  }

  return extractTabWithRules(tab, payload);
}

async function sendRepairModeCommand(action: "enter" | "exit"): Promise<RuntimeResponse> {
  const tab = await getCurrentActiveTab();
  if (!tab?.id || !tab.url) {
    return { ok: false, error: "无法获取当前标签页。" };
  }

  const unsupported = unsupportedReason(tab.url);
  if (unsupported) {
    return { ok: false, error: unsupported };
  }

  try {
    await ensureContentBridgeAvailable(tab.id);
    const response = (await chrome.tabs.sendMessage(tab.id, {
      type: CONTENT_REPAIR_MODE_MESSAGE,
      payload: { action }
    })) as RuntimeResponse;
    return response.ok ? response : { ok: false, error: response.error ?? "页面修正模式操作失败。" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: `页面修正模式操作失败：${message}`
    };
  }
}

function bindCommandShortcut(): void {
  chrome.commands.onCommand.addListener((command) => {
    if (command !== "extract_active_tab") {
      return;
    }

    void (async () => {
      const result = await handleExtractActiveTab();
      if (!result.ok) {
        console.error("[Content Exporter] keyboard shortcut extract failed:", result.error);
      }
    })();
  });
}

async function handleGetSessionArticle(
  payload: RuntimeMessage["payload"]
): Promise<RuntimeResponse<SessionArticleData>> {
  await pruneStoredArticles();

  const sessionId = payload?.sessionId;
  if (!sessionId) {
    return { ok: false, error: "缺少 sessionId。" };
  }

  const article = await getArticle(sessionId);
  if (!article) {
    return {
      ok: false,
      error: "会话已过期，请返回页面重新提取。"
    };
  }

  return {
    ok: true,
    data: { article }
  };
}

async function handleDeleteSessionArticle(
  payload: RuntimeMessage["payload"],
  senderTabId?: number
): Promise<RuntimeResponse> {
  const sessionId = payload?.sessionId;
  if (!sessionId) {
    return { ok: false, error: "缺少 sessionId。" };
  }

  await deleteArticle(sessionId);
  if (typeof senderTabId === "number") {
    await deleteReaderTabSession(senderTabId);
  }
  return { ok: true };
}

async function handleListCustomRules(): Promise<RuntimeResponse<CustomRemovalRulesData>> {
  const rules = await listCustomRemovalRules();
  return {
    ok: true,
    data: { rules }
  };
}

async function handleDeleteCustomRule(payload: RuntimeMessage["payload"]): Promise<RuntimeResponse<CustomRemovalRulesData>> {
  const ruleId = payload?.ruleId;
  if (!ruleId) {
    return { ok: false, error: "缺少 ruleId。" };
  }

  const rules = await deleteCustomRemovalRule(ruleId);
  return {
    ok: true,
    data: { rules }
  };
}

async function handleReaderTabRemoved(tabId: number): Promise<void> {
  const sessionId = await getReaderTabSession(tabId);
  await deleteReaderTabSession(tabId);
  if (sessionId) {
    await deleteArticle(sessionId);
  }
}

function bindTabCleanup(): void {
  chrome.tabs.onRemoved.addListener((tabId) => {
    void handleReaderTabRemoved(tabId);
  });
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isRuntimeMessage(message)) {
    return;
  }

  void (async () => {
    try {
      let response: RuntimeResponse;
      if (message.type === "EXTRACT_ACTIVE_TAB") {
        response = await handleExtractActiveTab();
      } else if (message.type === "EXTRACT_ACTIVE_TAB_WITH_RULES") {
        if (_sender.tab?.id && _sender.tab.url) {
          response = await extractTabWithRules(_sender.tab, {
            temporarySelectors: message.payload?.temporarySelectors,
            persistRules: message.payload?.persistRules
          });
        } else {
          response = await handleExtractActiveTab({
            temporarySelectors: message.payload?.temporarySelectors,
            persistRules: message.payload?.persistRules
          });
        }
      } else if (message.type === "ENTER_REPAIR_MODE") {
        response = await sendRepairModeCommand("enter");
      } else if (message.type === "EXIT_REPAIR_MODE") {
        response = await sendRepairModeCommand("exit");
      } else if (message.type === "LIST_CUSTOM_RULES") {
        response = await handleListCustomRules();
      } else if (message.type === "DELETE_CUSTOM_RULE") {
        response = await handleDeleteCustomRule(message.payload);
      } else if (message.type === "DELETE_SESSION_ARTICLE") {
        response = await handleDeleteSessionArticle(message.payload, _sender.tab?.id);
      } else {
        response = await handleGetSessionArticle(message.payload);
      }

      sendResponse(response);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      sendResponse({ ok: false, error: `后台处理失败：${messageText}` });
    }
  })();

  return true;
});

bindCommandShortcut();
bindTabCleanup();
void pruneStoredArticles();
