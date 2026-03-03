import { sendRuntimeMessage } from "../shared/message-bus";
import type { ExtractActiveTabData, RuntimeResponse } from "../shared/types";

const extractButton = document.querySelector<HTMLButtonElement>("#extract-btn");
const statusNode = document.querySelector<HTMLParagraphElement>("#status");

function setStatus(message: string, type: "info" | "warn" | "error" = "info"): void {
  if (!statusNode) {
    return;
  }

  statusNode.textContent = message;
  statusNode.classList.remove("warn", "error");

  if (type === "warn") {
    statusNode.classList.add("warn");
  }

  if (type === "error") {
    statusNode.classList.add("error");
  }
}

if (extractButton) {
  extractButton.addEventListener("click", async () => {
    extractButton.disabled = true;
    setStatus("正在提取正文...");

    try {
      const response = await sendRuntimeMessage<RuntimeResponse<ExtractActiveTabData>>({
        type: "EXTRACT_ACTIVE_TAB"
      });

      if (!response.ok || !response.data) {
        setStatus(response.error ?? "提取失败。", "error");
        return;
      }

      if (response.warning) {
        setStatus(`已打开阅读页：${response.warning}`, "warn");
      } else {
        setStatus("提取成功，已打开阅读页。", "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`提取失败：${message}`, "error");
    } finally {
      extractButton.disabled = false;
    }
  });
}
