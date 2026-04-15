import { sendRuntimeMessage } from "../shared/message-bus";
import type { ExtractActiveTabData, RuntimeResponse } from "../shared/types";

const extractButton = document.querySelector<HTMLButtonElement>("#extract-btn");
const repairButton = document.querySelector<HTMLButtonElement>("#repair-btn");
const manageRulesButton = document.querySelector<HTMLButtonElement>("#manage-rules-btn");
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

function setBusy(busy: boolean): void {
  if (extractButton) {
    extractButton.disabled = busy;
  }
  if (repairButton) {
    repairButton.disabled = busy;
  }
  if (manageRulesButton) {
    manageRulesButton.disabled = busy;
  }
}

async function runExtraction(): Promise<void> {
  setBusy(true);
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
    setBusy(false);
  }
}

async function enterRepairMode(): Promise<void> {
  setBusy(true);
  setStatus("正在进入交互修正模式...");

  try {
    const response = await sendRuntimeMessage<RuntimeResponse>({
      type: "ENTER_REPAIR_MODE"
    });

    if (!response.ok) {
      setStatus(response.error ?? "进入交互修正模式失败。", "error");
      return;
    }

    setStatus("已进入交互修正模式，请回到页面点选误识别区域。", "info");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`进入交互修正模式失败：${message}`, "error");
  } finally {
    setBusy(false);
  }
}

extractButton?.addEventListener("click", () => {
  void runExtraction();
});

repairButton?.addEventListener("click", () => {
  void enterRepairMode();
});

manageRulesButton?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});
