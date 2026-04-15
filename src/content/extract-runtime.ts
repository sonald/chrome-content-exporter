import {
  CONTENT_EXTRACT_BRIDGE_READY_MESSAGE,
  CONTENT_EXTRACT_MESSAGE,
  CONTENT_REPAIR_MODE_MESSAGE,
  type ExtractionRulePayload,
  type ExtractActiveTabData,
  type RuntimeResponse
} from "../shared/types";
import { sendRuntimeMessage } from "../shared/message-bus";
import { enterRepairMode, exitRepairMode } from "./repair-overlay";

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

async function extractMainFromDocumentWithRetry(documentNode: Document, url: string, options: ExtractionRulePayload = {}) {
  extractPipelineModulePromise ??= (async () => {
    if (!window[EXTRACT_PIPELINE_RUNTIME_KEY]) {
      const runtimeModule = await import("./extract-pipeline-runtime");
      runtimeModule.onExecute();
    }

    const runtime = window[EXTRACT_PIPELINE_RUNTIME_KEY];
    if (!runtime) {
      throw new Error("提取运行时未初始化。");
    }

    return runtime;
  })().catch((error) => {
    extractPipelineModulePromise = undefined;
    throw error;
  });

  const runtime = await extractPipelineModulePromise;
  return runtime(documentNode, url, options);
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
      if (payload.type === CONTENT_EXTRACT_BRIDGE_READY_MESSAGE) {
        sendResponse({ ok: true } satisfies RuntimeResponse);
        return;
      }

      if (payload.type === CONTENT_REPAIR_MODE_MESSAGE) {
        const action = (message as { payload?: { action?: string } }).payload?.action;
        if (action === "enter") {
          enterRepairMode({
            onComplete: async (rulePayload) => {
              const response = await sendRuntimeMessage<RuntimeResponse<ExtractActiveTabData>>({
                type: "EXTRACT_ACTIVE_TAB_WITH_RULES",
                payload: {
                  temporarySelectors: rulePayload.temporarySelectors,
                  persistRules: rulePayload.persistRules
                }
              });

              if (!response.ok) {
                throw new Error(response.error ?? "修正提取失败。");
              }
            }
          });
          sendResponse({ ok: true } satisfies RuntimeResponse);
          return;
        }

        exitRepairMode();
        sendResponse({ ok: true } satisfies RuntimeResponse);
        return;
      }

      if (payload.type !== CONTENT_EXTRACT_MESSAGE) {
        return;
      }

      const extractionPayload = (message as { payload?: ExtractionRulePayload }).payload ?? {};
      void extractMainFromDocumentWithRetry(document, location.href, extractionPayload)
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
