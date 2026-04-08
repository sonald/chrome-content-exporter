import { isRuntimeMessage } from "../shared/message-bus";
import contentScriptLoaderFile from "../content/extract-main?script";
import {
  deleteArticle,
  deleteReaderTabSession,
  getArticle,
  getReaderTabSession,
  pruneStoredArticles,
  saveArticle,
  saveReaderTabSession
} from "../shared/storage";
import {
  CONTENT_EXTRACT_MESSAGE,
  type ExtractActiveTabData,
  type ExtractedArticle,
  type RawExtractedArticle,
  type RuntimeMessage,
  type RuntimeResponse,
  type SessionArticleData
} from "../shared/types";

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

async function ensureContentScriptInjected(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [contentScriptLoaderFile]
  });
}

async function handleExtractActiveTab(): Promise<RuntimeResponse<ExtractActiveTabData>> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    return { ok: false, error: "无法获取当前标签页。" };
  }

  const unsupported = unsupportedReason(tab.url);
  if (unsupported) {
    return { ok: false, error: unsupported };
  }

  let extraction: RuntimeResponse<RawExtractedArticle>;
  try {
    extraction = await requestContentExtraction(tab.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Receiving end does not exist") || message.includes("Could not establish connection")) {
      try {
        await ensureContentScriptInjected(tab.id);
        extraction = await requestContentExtraction(tab.id);
      } catch (retryError) {
        const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
        return {
          ok: false,
          error: `页面内容脚本注入失败：${retryMessage}`
        };
      }
    } else {
      return {
        ok: false,
        error: `提取失败：${message}`
      };
    }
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
