import { exportImagePdf } from "../exporters/export-image-pdf";
import { exportOfflineEpub } from "../exporters/export-epub";
import { exportLongImage } from "../exporters/export-long-image";
import { exportPrintPdf } from "../exporters/export-print-pdf";
import { sendRuntimeMessage } from "../shared/message-bus";
import type {
  ExportFormat,
  ExportResult,
  ExtractedArticle,
  RuntimeResponse,
  SessionArticleData
} from "../shared/types";

const titleNode = document.querySelector<HTMLHeadingElement>("#article-title");
const subtitleNode = document.querySelector<HTMLParagraphElement>("#article-subtitle");
const statusNode = document.querySelector<HTMLElement>("#status");
const warningsNode = document.querySelector<HTMLElement>("#warnings");
const articleContentNode = document.querySelector<HTMLElement>("#article-content");
const actionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".actions button"));

const params = new URLSearchParams(location.search);
const sessionId = params.get("sessionId");

let article: ExtractedArticle | null = null;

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

function renderWarnings(messages: string[]): void {
  if (!warningsNode) {
    return;
  }

  if (messages.length === 0) {
    warningsNode.hidden = true;
    warningsNode.textContent = "";
    return;
  }

  warningsNode.hidden = false;
  warningsNode.innerHTML = `<strong>提示</strong><br />${messages.map((item) => `- ${item}`).join("<br />")}`;
}

function setButtonsDisabled(disabled: boolean): void {
  actionButtons.forEach((button) => {
    button.disabled = disabled;
  });
}

function renderArticle(data: ExtractedArticle): void {
  if (titleNode) {
    titleNode.textContent = data.title;
  }

  if (subtitleNode) {
    const meta: string[] = [];
    if (data.byline) {
      meta.push(data.byline);
    }
    if (data.siteName) {
      meta.push(data.siteName);
    }
    if (data.sourceUrl) {
      meta.push(data.sourceUrl);
    }

    subtitleNode.textContent = meta.join(" · ");
  }

  if (articleContentNode) {
    articleContentNode.classList.toggle("site-arxiv", data.layoutHint === "site-arxiv" || data.siteName?.toLowerCase() === "arxiv");
    articleContentNode.classList.toggle("site-x-v2", data.layoutHint === "site-x-v2");
    articleContentNode.innerHTML = data.contentHtml;
  }

  renderWarnings(data.warnings);
}

async function runExporter(format: ExportFormat): Promise<ExportResult> {
  if (!articleContentNode || !article) {
    return {
      ok: false,
      error: "正文尚未加载完成。"
    };
  }

  if (format === "print-pdf") {
    return exportPrintPdf();
  }

  if (format === "image-pdf") {
    return exportImagePdf(articleContentNode, article.title);
  }

  if (format === "long-image") {
    return exportLongImage(articleContentNode, article.title);
  }

  return exportOfflineEpub(article);
}

async function ensureEpubPermission(format: ExportFormat): Promise<{ ok: boolean; error?: string }> {
  if (format !== "epub-offline") {
    return { ok: true };
  }

  if (!chrome.permissions?.contains || !chrome.permissions?.request) {
    return { ok: true };
  }

  const hasPermission = await chrome.permissions.contains({ origins: ["<all_urls>"] });
  if (hasPermission) {
    return { ok: true };
  }

  const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
  if (!granted) {
    return {
      ok: false,
      error: "需要授权站点访问权限，才能下载图片并打包离线 EPUB。"
    };
  }

  return { ok: true };
}

async function exportByFormat(format: ExportFormat): Promise<void> {
  if (!sessionId) {
    setStatus("缺少 sessionId，无法导出。", "error");
    return;
  }

  setButtonsDisabled(true);
  setStatus("正在准备导出...");

  try {
    const permissionResult = await ensureEpubPermission(format);
    if (!permissionResult.ok) {
      setStatus(permissionResult.error ?? "权限申请失败。", "error");
      return;
    }

    const prepareResponse = await sendRuntimeMessage<RuntimeResponse<SessionArticleData>>({
      type: "EXPORT_ARTICLE",
      payload: {
        sessionId,
        format
      }
    });

    if (!prepareResponse.ok) {
      setStatus(prepareResponse.error ?? "导出准备失败。", "error");
      return;
    }

    const result = await runExporter(format);
    if (!result.ok) {
      setStatus(result.error ?? "导出失败。", "error");
      return;
    }

    if (result.warning) {
      setStatus(`导出完成：${result.warning}`, "warn");
    } else {
      setStatus(`导出完成：${result.fileName ?? "文件已生成"}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`导出失败：${message}`, "error");
  } finally {
    setButtonsDisabled(false);
  }
}

async function loadArticle(): Promise<void> {
  if (!sessionId) {
    setStatus("缺少 sessionId。请回到原页面重新提取。", "error");
    return;
  }

  setStatus("正在加载正文...");

  try {
    const response = await sendRuntimeMessage<RuntimeResponse<SessionArticleData>>({
      type: "GET_SESSION_ARTICLE",
      payload: {
        sessionId
      }
    });

    if (!response.ok || !response.data) {
      setStatus(response.error ?? "加载失败。", "error");
      return;
    }

    article = response.data.article;
    renderArticle(article);

    if (response.warning) {
      setStatus(response.warning, "warn");
    } else {
      setStatus("正文已加载，可以导出。", "info");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`加载失败：${message}`, "error");
  }
}

actionButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const format = button.dataset.format as ExportFormat | undefined;
    if (!format) {
      return;
    }

    void exportByFormat(format);
  });
});

void loadArticle();
