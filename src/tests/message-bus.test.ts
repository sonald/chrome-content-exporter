import { describe, expect, it, vi } from "vitest";
import { isRuntimeMessage, sendRuntimeMessage } from "../shared/message-bus";

describe("message bus", () => {
  it("validates runtime messages", () => {
    expect(isRuntimeMessage({ type: "EXTRACT_ACTIVE_TAB" })).toBe(true);
    expect(
      isRuntimeMessage({
        type: "EXPORT_ARTICLE",
        payload: { sessionId: "abc", format: "epub-offline" }
      })
    ).toBe(true);

    expect(isRuntimeMessage({ type: "UNKNOWN" })).toBe(false);
    expect(
      isRuntimeMessage({
        type: "EXPORT_ARTICLE",
        payload: { sessionId: 1 }
      })
    ).toBe(false);
  });

  it("delegates to chrome runtime sendMessage", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    (globalThis as unknown as { chrome: typeof chrome }).chrome = {
      runtime: {
        sendMessage
      }
    } as typeof chrome;

    const response = await sendRuntimeMessage<{ ok: boolean }>({ type: "EXTRACT_ACTIVE_TAB" });

    expect(sendMessage).toHaveBeenCalledOnce();
    expect(response.ok).toBe(true);
  });
});
