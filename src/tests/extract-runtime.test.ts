import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_EXTRACT_BRIDGE_READY_MESSAGE,
  CONTENT_EXTRACT_MESSAGE,
  type RuntimeResponse
} from "../shared/types";

type ContentMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
) => boolean | void;

const EXTRACT_PIPELINE_RUNTIME_KEY = "__contentExporterExtractPipelineRuntime";
const CONTENT_BRIDGE_BOUND_FLAG = "__contentExporterBridgeBound";
const TEST_HOOK_BOUND_FLAG = "__contentExporterTestHookBound";

function waitForContentResponse(
  listener: ContentMessageListener | undefined,
  message: unknown
): Promise<{ response: unknown; keepsChannelOpen: boolean | void }> {
  return new Promise((resolve) => {
    let settled = false;
    let keepsChannelOpen: boolean | void;
    const sendResponse = (response?: unknown) => {
      settled = true;
      resolve({ response, keepsChannelOpen });
    };

    keepsChannelOpen = listener?.(
      message,
      {} as chrome.runtime.MessageSender,
      sendResponse
    );

    if (!keepsChannelOpen && !settled) {
      resolve({ response: undefined, keepsChannelOpen });
    }
  });
}

describe("extract runtime bridge", () => {
  let runtimeMessageListener: ContentMessageListener | undefined;

  beforeEach(() => {
    vi.resetModules();
    runtimeMessageListener = undefined;
    delete (window as Window & { [EXTRACT_PIPELINE_RUNTIME_KEY]?: unknown })[EXTRACT_PIPELINE_RUNTIME_KEY];
    delete (window as Window & { [CONTENT_BRIDGE_BOUND_FLAG]?: unknown })[CONTENT_BRIDGE_BOUND_FLAG];
    delete (window as Window & { [TEST_HOOK_BOUND_FLAG]?: unknown })[TEST_HOOK_BOUND_FLAG];

    (globalThis as unknown as { chrome: typeof chrome }).chrome = {
      runtime: {
        onMessage: {
          addListener: (listener: ContentMessageListener) => {
            runtimeMessageListener = listener;
          }
        }
      }
    } as typeof chrome;
  });

  it("loads the runtime module on demand and initializes it before extraction", async () => {
    const runtimeExtractor = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        title: "Loaded on demand"
      }
    } satisfies RuntimeResponse<{ title: string }>);
    const onExecute = vi.fn(() => {
      (window as Window & { [EXTRACT_PIPELINE_RUNTIME_KEY]?: typeof runtimeExtractor })[
        EXTRACT_PIPELINE_RUNTIME_KEY
      ] = runtimeExtractor;
    });

    vi.doMock("../content/extract-pipeline-runtime", () => ({
      onExecute
    }));

    const runtimeModule = await import("../content/extract-runtime");
    runtimeModule.bindContentExtractBridge();

    const { response, keepsChannelOpen } = await waitForContentResponse(runtimeMessageListener, {
      type: CONTENT_EXTRACT_MESSAGE
    });

    expect(keepsChannelOpen).toBe(true);
    expect(onExecute).toHaveBeenCalledOnce();
    expect(runtimeExtractor).toHaveBeenCalledWith(document, location.href, {});
    expect(response).toMatchObject({
      ok: true,
      data: {
        title: "Loaded on demand"
      }
    });
  });

  it("reuses an initialized runtime without importing again", async () => {
    const runtimeExtractor = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        title: "Preloaded"
      }
    } satisfies RuntimeResponse<{ title: string }>);
    const onExecute = vi.fn(() => {
      throw new Error("should not reinitialize");
    });

    (window as Window & { [EXTRACT_PIPELINE_RUNTIME_KEY]?: typeof runtimeExtractor })[
      EXTRACT_PIPELINE_RUNTIME_KEY
    ] = runtimeExtractor;

    vi.doMock("../content/extract-pipeline-runtime", () => ({
      onExecute
    }));

    const runtimeModule = await import("../content/extract-runtime");
    runtimeModule.bindContentExtractBridge();

    const { response } = await waitForContentResponse(runtimeMessageListener, {
      type: CONTENT_EXTRACT_MESSAGE
    });

    expect(onExecute).not.toHaveBeenCalled();
    expect(runtimeExtractor).toHaveBeenCalledOnce();
    expect(response).toMatchObject({
      ok: true,
      data: {
        title: "Preloaded"
      }
    });
  });

  it("responds to the bridge-ready ping immediately after binding", async () => {
    const runtimeModule = await import("../content/extract-runtime");
    runtimeModule.bindContentExtractBridge();

    const { response, keepsChannelOpen } = await waitForContentResponse(runtimeMessageListener, {
      type: CONTENT_EXTRACT_BRIDGE_READY_MESSAGE
    });

    expect(keepsChannelOpen).toBeUndefined();
    expect(response).toEqual({ ok: true });
  });
});
