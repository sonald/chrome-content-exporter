import { getExporterDefinition } from "./exporter-registry";
import { sendRuntimeMessage } from "../shared/message-bus";
import {
  DEFAULT_EXPORT_APPEARANCE_SETTINGS,
  getExportAppearanceSettings,
  saveExportAppearanceSettings
} from "../shared/storage";
import type {
  ExportAppearanceSettings,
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
const readerFontScaleInput = document.querySelector<HTMLInputElement>("#reader-font-scale");
const readerFontScaleValue = document.querySelector<HTMLOutputElement>("#reader-font-scale-value");
const printFontScaleInput = document.querySelector<HTMLInputElement>("#print-font-scale");
const printFontScaleValue = document.querySelector<HTMLOutputElement>("#print-font-scale-value");
const printMarginInput = document.querySelector<HTMLInputElement>("#print-margin-mm");
const printMarginValue = document.querySelector<HTMLOutputElement>("#print-margin-mm-value");
const appearanceStatusNode = document.querySelector<HTMLParagraphElement>("#appearance-status");
const appearanceResetButton = document.querySelector<HTMLButtonElement>("#appearance-reset");
const dynamicSettingsStyleId = "dynamic-export-appearance";

const params = new URLSearchParams(location.search);
const sessionId = params.get("sessionId");

let article: ExtractedArticle | null = null;
let appearanceSaveTimer: number | undefined;
let appearanceStatusTimer: number | undefined;
let sessionCleanupSent = false;

function ensureDynamicSettingsStyle(): HTMLStyleElement {
  const existing = document.getElementById(dynamicSettingsStyleId);
  if (existing instanceof HTMLStyleElement) {
    return existing;
  }

  const style = document.createElement("style");
  style.id = dynamicSettingsStyleId;
  document.head.appendChild(style);
  return style;
}

function applyAppearanceSettings(settings: ExportAppearanceSettings): void {
  const readerScale = settings.readerFontScale / 100;
  const printScale = settings.printFontScale / 100;
  const printMargin = settings.printMarginMm;
  const style = ensureDynamicSettingsStyle();

  style.textContent = `
    .article {
      font-size: ${18 * readerScale}px;
    }

    .article.site-x-v2 {
      font-size: ${16 * readerScale}px;
    }

    .article.site-arxiv {
      font-size: ${17 * readerScale}px;
    }

    .article.site-medium {
      font-size: ${17 * readerScale}px;
    }

    @media print {
      .article {
        font-size: ${12 * printScale}pt;
      }

      .article.site-x-v2 {
        font-size: ${11.5 * printScale}pt;
      }

      .article.site-arxiv {
        font-size: ${11.5 * printScale}pt;
      }

      .article.site-medium {
        font-size: ${11.5 * printScale}pt;
      }

      @page {
        margin: ${printMargin}mm;
      }
    }
  `;
}

function readAppearanceSettingsFromForm(): ExportAppearanceSettings {
  return {
    readerFontScale: Number(readerFontScaleInput?.value) || DEFAULT_EXPORT_APPEARANCE_SETTINGS.readerFontScale,
    printFontScale: Number(printFontScaleInput?.value) || DEFAULT_EXPORT_APPEARANCE_SETTINGS.printFontScale,
    printMarginMm: Number(printMarginInput?.value) || DEFAULT_EXPORT_APPEARANCE_SETTINGS.printMarginMm
  };
}

function updateAppearanceValueLabels(settings: ExportAppearanceSettings): void {
  if (readerFontScaleValue) {
    readerFontScaleValue.value = `${settings.readerFontScale}%`;
  }

  if (printFontScaleValue) {
    printFontScaleValue.value = `${settings.printFontScale}%`;
  }

  if (printMarginValue) {
    printMarginValue.value = `${settings.printMarginMm}mm`;
  }
}

function populateAppearanceForm(settings: ExportAppearanceSettings): void {
  if (readerFontScaleInput) {
    readerFontScaleInput.value = String(settings.readerFontScale);
  }

  if (printFontScaleInput) {
    printFontScaleInput.value = String(settings.printFontScale);
  }

  if (printMarginInput) {
    printMarginInput.value = String(settings.printMarginMm);
  }

  updateAppearanceValueLabels(settings);
}

function setAppearanceStatus(message: string): void {
  if (!appearanceStatusNode) {
    return;
  }

  appearanceStatusNode.textContent = message;
}

function scheduleAppearanceStatusClear(message: string): void {
  if (appearanceStatusTimer) {
    window.clearTimeout(appearanceStatusTimer);
  }

  appearanceStatusTimer = window.setTimeout(() => {
    if (appearanceStatusNode?.textContent === message) {
      setAppearanceStatus("");
    }
  }, 1500);
}

async function persistAppearanceSettings(settings: ExportAppearanceSettings, message: string): Promise<void> {
  const saved = await saveExportAppearanceSettings(settings);
  populateAppearanceForm(saved);
  applyAppearanceSettings(saved);
  setAppearanceStatus(message);
  scheduleAppearanceStatusClear(message);
}

function scheduleAppearanceSave(): void {
  if (appearanceSaveTimer) {
    window.clearTimeout(appearanceSaveTimer);
  }

  const settings = readAppearanceSettingsFromForm();
  appearanceSaveTimer = window.setTimeout(() => {
    void persistAppearanceSettings(settings, "排版设置已保存。");
  }, 180);
}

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
    if (data.publishedTime) {
      meta.push(data.publishedTime);
    }
    if (data.sourceUrl) {
      meta.push(data.sourceUrl);
    }

    subtitleNode.textContent = meta.join(" · ");
  }

  if (articleContentNode) {
    articleContentNode.classList.toggle("site-arxiv", data.layoutHint === "site-arxiv" || data.siteName?.toLowerCase() === "arxiv");
    articleContentNode.classList.toggle("site-x-v2", data.layoutHint === "site-x-v2");
    articleContentNode.classList.toggle("site-medium", data.layoutHint === "site-medium");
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

  const exporter = getExporterDefinition(format);
  if (exporter.ensureReady) {
    const ready = await exporter.ensureReady({ article, articleContentNode });
    if (!ready.ok) {
      return {
        ok: false,
        error: ready.error ?? "导出准备失败。"
      };
    }
  }

  return exporter.run({ article, articleContentNode });
}

async function exportByFormat(format: ExportFormat): Promise<void> {
  setButtonsDisabled(true);
  setStatus("正在准备导出...");

  try {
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

async function loadAppearanceSettings(): Promise<void> {
  const settings = await getExportAppearanceSettings();
  populateAppearanceForm(settings);
  applyAppearanceSettings(settings);
}

function clearPendingAppearanceTimers(): void {
  if (appearanceSaveTimer) {
    window.clearTimeout(appearanceSaveTimer);
    appearanceSaveTimer = undefined;
  }

  if (appearanceStatusTimer) {
    window.clearTimeout(appearanceStatusTimer);
    appearanceStatusTimer = undefined;
  }
}

function cleanupSessionArticle(): void {
  if (!sessionId || sessionCleanupSent) {
    return;
  }

  sessionCleanupSent = true;
  void sendRuntimeMessage<RuntimeResponse>({
    type: "DELETE_SESSION_ARTICLE",
    payload: { sessionId }
  }).catch(() => {
    // Ignore unload-time delivery failures. Background TTL cleanup is the fallback.
  });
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

for (const input of [readerFontScaleInput, printFontScaleInput, printMarginInput]) {
  input?.addEventListener("input", () => {
    const settings = readAppearanceSettingsFromForm();
    updateAppearanceValueLabels(settings);
    applyAppearanceSettings(settings);
    setAppearanceStatus("正在预览...");
    scheduleAppearanceSave();
  });

  input?.addEventListener("change", () => {
    if (appearanceSaveTimer) {
      window.clearTimeout(appearanceSaveTimer);
    }
    void persistAppearanceSettings(readAppearanceSettingsFromForm(), "排版设置已保存。");
  });
}

appearanceResetButton?.addEventListener("click", () => {
  if (appearanceSaveTimer) {
    window.clearTimeout(appearanceSaveTimer);
  }

  void persistAppearanceSettings(DEFAULT_EXPORT_APPEARANCE_SETTINGS, "已恢复默认排版设置。");
});

window.addEventListener("pagehide", () => {
  clearPendingAppearanceTimers();
  cleanupSessionArticle();
});

void loadAppearanceSettings();
void loadArticle();
