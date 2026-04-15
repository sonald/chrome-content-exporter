import { sendRuntimeMessage } from "../shared/message-bus";
import type { CustomRemovalRule, CustomRemovalRulesData, RuntimeResponse } from "../shared/types";

const statusNode = document.querySelector<HTMLParagraphElement>("#status");
const emptyStateNode = document.querySelector<HTMLDivElement>("#empty-state");
const ruleListNode = document.querySelector<HTMLDivElement>("#rule-list");

function setStatus(message: string, type: "info" | "error" = "info"): void {
  if (!statusNode) {
    return;
  }

  statusNode.textContent = message;
  statusNode.classList.toggle("error", type === "error");
}

function formatScope(rule: CustomRemovalRule): string {
  return `${rule.scope.hostname}${rule.scope.pathnamePrefix === "/" ? "" : rule.scope.pathnamePrefix}`;
}

function formatCreatedAt(createdAt: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(createdAt);
}

async function deleteRule(ruleId: string): Promise<void> {
  setStatus("正在删除规则...");
  try {
    const response = await sendRuntimeMessage<RuntimeResponse<CustomRemovalRulesData>>({
      type: "DELETE_CUSTOM_RULE",
      payload: { ruleId }
    });

    if (!response.ok || !response.data) {
      setStatus(response.error ?? "删除规则失败。", "error");
      return;
    }

    renderRules(response.data.rules);
    setStatus("规则已删除。");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`删除规则失败：${message}`, "error");
  }
}

function renderRules(rules: CustomRemovalRule[]): void {
  if (!ruleListNode || !emptyStateNode) {
    return;
  }

  emptyStateNode.hidden = rules.length > 0;
  ruleListNode.innerHTML = "";

  for (const rule of rules) {
    const card = document.createElement("article");
    card.className = "rule-card";
    const header = document.createElement("div");
    header.className = "rule-card-header";

    const info = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = rule.label || rule.detectedText || "未命名规则";
    const scope = document.createElement("p");
    scope.className = "rule-meta";
    scope.textContent = `作用范围：${formatScope(rule)}`;
    const createdAt = document.createElement("p");
    createdAt.className = "rule-meta";
    createdAt.textContent = `创建时间：${formatCreatedAt(rule.createdAt)}`;
    info.append(title, scope, createdAt);

    const deleteButton = document.createElement("button");
    deleteButton.className = "rule-delete";
    deleteButton.type = "button";
    deleteButton.textContent = "删除";

    header.append(info, deleteButton);

    const selector = document.createElement("p");
    selector.className = "rule-selector";
    selector.textContent = rule.selector;

    const sample = document.createElement("p");
    sample.className = "rule-sample";
    sample.textContent = `示例页面：${rule.sourceUrlSample}`;

    card.append(header, selector, sample);
    deleteButton?.addEventListener("click", () => {
      void deleteRule(rule.id);
    });
    ruleListNode.appendChild(card);
  }
}

async function loadRules(): Promise<void> {
  setStatus("正在加载规则...");
  try {
    const response = await sendRuntimeMessage<RuntimeResponse<CustomRemovalRulesData>>({
      type: "LIST_CUSTOM_RULES"
    });

    if (!response.ok || !response.data) {
      setStatus(response.error ?? "加载规则失败。", "error");
      return;
    }

    renderRules(response.data.rules);
    setStatus(response.data.rules.length > 0 ? `已加载 ${response.data.rules.length} 条规则。` : "当前还没有保存规则。");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`加载规则失败：${message}`, "error");
  }
}

void loadRules();
