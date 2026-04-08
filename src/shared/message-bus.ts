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
    candidate.type !== "GET_SESSION_ARTICLE" &&
    candidate.type !== "DELETE_SESSION_ARTICLE"
  ) {
    return false;
  }

  if (!candidate.payload) {
    return true;
  }

  if (typeof candidate.payload !== "object") {
    return false;
  }

  const payload = candidate.payload as { sessionId?: unknown };
  if (payload.sessionId !== undefined && typeof payload.sessionId !== "string") {
    return false;
  }

  return true;
}
