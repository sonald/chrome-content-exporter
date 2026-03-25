import {
  CONTENT_EXTRACT_MESSAGE,
  type ExtractActiveTabData,
  type RuntimeResponse
} from "../shared/types";
import { extractMainFromDocumentWithRetry } from "./extract-pipeline";

const TEST_HOOK_QUERY_PARAM = "__ce_test_hook";
const TEST_TRIGGER_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER";
const TEST_TRIGGER_RESULT_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER_RESULT";

function isTestHookEnabled(url: string): boolean {
  try {
    if (new URL(url).searchParams.get(TEST_HOOK_QUERY_PARAM) === "1") {
      return true;
    }
  } catch {
    // Ignore malformed or rewritten URLs and fall back to navigation entries below.
  }

  try {
    const navigationEntries = globalThis.performance?.getEntriesByType?.("navigation") ?? [];
    return navigationEntries.some((entry) => {
      const entryUrl = typeof (entry as PerformanceEntry & { name?: string }).name === "string"
        ? (entry as PerformanceEntry & { name?: string }).name
        : "";
      return entryUrl ? new URL(entryUrl).searchParams.get(TEST_HOOK_QUERY_PARAM) === "1" : false;
    });
  } catch {
    return false;
  }
}

function bindTestHookBridge(): void {
  if (!isTestHookEnabled(location.href) || !chrome.runtime?.sendMessage) {
    return;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || typeof event.data !== "object") {
      return;
    }

    const payload = event.data as { type?: string; requestId?: string };
    if (payload.type !== TEST_TRIGGER_MESSAGE) {
      return;
    }

    const requestId = typeof payload.requestId === "string" ? payload.requestId : String(Date.now());
    void chrome.runtime
      .sendMessage({
        type: "EXTRACT_ACTIVE_TAB"
      })
      .then((result: RuntimeResponse<ExtractActiveTabData>) => {
        window.postMessage(
          {
            type: TEST_TRIGGER_RESULT_MESSAGE,
            requestId,
            result
          },
          "*"
        );
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        window.postMessage(
          {
            type: TEST_TRIGGER_RESULT_MESSAGE,
            requestId,
            result: {
              ok: false,
              error: `测试触发失败：${message}`
            } satisfies RuntimeResponse<ExtractActiveTabData>
          },
          "*"
        );
      });
  });
}

export function bindContentExtractBridge(): void {
  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
      if (!message || typeof message !== "object") {
        return;
      }

      const payload = message as { type?: string };
      if (payload.type !== CONTENT_EXTRACT_MESSAGE) {
        return;
      }

      void extractMainFromDocumentWithRetry(document, location.href)
        .then((response) => sendResponse(response))
        .catch((error: unknown) => {
          const messageText = error instanceof Error ? error.message : String(error);
          sendResponse({
            ok: false,
            error: `内容提取失败：${messageText}`
          });
        });

      return true;
    });
  }

  bindTestHookBridge();
}
