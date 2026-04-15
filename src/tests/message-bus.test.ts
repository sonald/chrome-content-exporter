import { describe, expect, it, vi } from "vitest";
import { isRuntimeMessage, sendRuntimeMessage } from "../shared/message-bus";

describe("message bus", () => {
  it("validates runtime messages", () => {
    expect(isRuntimeMessage({ type: "EXTRACT_ACTIVE_TAB" })).toBe(true);
    expect(
      isRuntimeMessage({
        type: "GET_SESSION_ARTICLE",
        payload: { sessionId: "abc" }
      })
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: "DELETE_SESSION_ARTICLE",
        payload: { sessionId: "abc" }
      })
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: "EXTRACT_ACTIVE_TAB_WITH_RULES",
        payload: {
          temporarySelectors: ['[data-content-exporter-repair-id="1"]'],
          persistRules: []
        }
      })
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: "DELETE_CUSTOM_RULE",
        payload: { ruleId: "rule-1" }
      })
    ).toBe(true);

    expect(isRuntimeMessage({ type: "UNKNOWN" })).toBe(false);
    expect(
      isRuntimeMessage({
        type: "GET_SESSION_ARTICLE",
        payload: { sessionId: 1 }
      })
    ).toBe(false);
    expect(
      isRuntimeMessage({
        type: "DELETE_CUSTOM_RULE",
        payload: { ruleId: 1 }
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
