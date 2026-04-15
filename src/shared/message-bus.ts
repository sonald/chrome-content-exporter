import type { RuntimeMessage } from "./types";

export async function sendRuntimeMessage<TResponse>(
  message: RuntimeMessage
): Promise<TResponse> {
  return chrome.runtime.sendMessage(message) as Promise<TResponse>;
}

export function isRuntimeMessage(value: unknown): value is RuntimeMessage {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<RuntimeMessage>;
  if (
    candidate.type !== "EXTRACT_ACTIVE_TAB" &&
    candidate.type !== "EXTRACT_ACTIVE_TAB_WITH_RULES" &&
    candidate.type !== "GET_SESSION_ARTICLE" &&
    candidate.type !== "DELETE_SESSION_ARTICLE" &&
    candidate.type !== "ENTER_REPAIR_MODE" &&
    candidate.type !== "EXIT_REPAIR_MODE" &&
    candidate.type !== "LIST_CUSTOM_RULES" &&
    candidate.type !== "DELETE_CUSTOM_RULE"
  ) {
    return false;
  }

  if (!candidate.payload) {
    return true;
  }

  if (typeof candidate.payload !== "object") {
    return false;
  }

  const payload = candidate.payload as {
    sessionId?: unknown;
    ruleId?: unknown;
    temporarySelectors?: unknown;
    persistRules?: unknown;
  };
  if (payload.sessionId !== undefined && typeof payload.sessionId !== "string") {
    return false;
  }
  if (payload.ruleId !== undefined && typeof payload.ruleId !== "string") {
    return false;
  }
  if (payload.temporarySelectors !== undefined && !Array.isArray(payload.temporarySelectors)) {
    return false;
  }
  if (Array.isArray(payload.temporarySelectors) && payload.temporarySelectors.some((item) => typeof item !== "string")) {
    return false;
  }
  if (payload.persistRules !== undefined && !Array.isArray(payload.persistRules)) {
    return false;
  }

  return true;
}
