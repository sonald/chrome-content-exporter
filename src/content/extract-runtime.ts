import {
  CONTENT_EXTRACT_MESSAGE,
  type ExtractActiveTabData,
  type RuntimeResponse
} from "../shared/types";
import extractPipelineRuntimeScript from "./extract-pipeline-runtime?script";

const TEST_HOOK_QUERY_PARAM = "__ce_test_hook";
const TEST_TRIGGER_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER";
const TEST_TRIGGER_RESULT_MESSAGE = "CONTENT_EXPORTER_TEST_TRIGGER_RESULT";
const TEST_HOOK_READY_ATTR = "data-content-exporter-test-hook-ready";
const CONTENT_BRIDGE_BOUND_FLAG = "__contentExporterBridgeBound";
const TEST_HOOK_BOUND_FLAG = "__contentExporterTestHookBound";
const EXTRACT_PIPELINE_RUNTIME_KEY = "__contentExporterExtractPipelineRuntime";

type ContentExporterWindow = Window & {
  [CONTENT_BRIDGE_BOUND_FLAG]?: boolean;
  [TEST_HOOK_BOUND_FLAG]?: boolean;
  [EXTRACT_PIPELINE_RUNTIME_KEY]?: typeof import("./extract-pipeline").extractMainFromDocumentWithRetry;
};

let extractPipelineModulePromise: Promise<typeof import("./extract-pipeline").extractMainFromDocumentWithRetry> | undefined;

async function extractMainFromDocumentWithRetry(documentNode: Document, url: string) {
  extractPipelineModulePromise ??= (async () => {
    if (!window[EXTRACT_PIPELINE_RUNTIME_KEY]) {
      await import(
        /* @vite-ignore */
        chrome.runtime.getURL(extractPipelineRuntimeScript)
      );
    }

    const runtime = window[EXTRACT_PIPELINE_RUNTIME_KEY];
    if (!runtime) {
      throw new Error("提取运行时未初始化。");
    }

    return runtime;
  })();

  const runtime = await extractPipelineModulePromise;
  return runtime(documentNode, url);
}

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
  const runtimeWindow = window as ContentExporterWindow;
  if (!isTestHookEnabled(location.href) || !chrome.runtime?.sendMessage || runtimeWindow[TEST_HOOK_BOUND_FLAG]) {
    return;
  }

  runtimeWindow[TEST_HOOK_BOUND_FLAG] = true;
  document.documentElement.setAttribute(TEST_HOOK_READY_ATTR, "1");

  const handleTrigger = (requestIdValue: string) => {
    const requestId = requestIdValue || String(Date.now());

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
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || typeof event.data !== "object") {
      return;
    }

    const payload = event.data as { type?: string; requestId?: string };
    if (payload.type !== TEST_TRIGGER_MESSAGE) {
      return;
    }

    handleTrigger(typeof payload.requestId === "string" ? payload.requestId : String(Date.now()));
  });

  document.addEventListener(TEST_TRIGGER_MESSAGE, (event) => {
    const detail = event instanceof CustomEvent ? event.detail : undefined;
    const requestId = detail && typeof detail.requestId === "string" ? detail.requestId : String(Date.now());
    handleTrigger(requestId);
  });
}

export function bindContentExtractBridge(): void {
  const runtimeWindow = window as ContentExporterWindow;
  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage && !runtimeWindow[CONTENT_BRIDGE_BOUND_FLAG]) {
    runtimeWindow[CONTENT_BRIDGE_BOUND_FLAG] = true;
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
