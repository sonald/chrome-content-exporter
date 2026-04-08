import type { ExportFormat, ExportResult, ExtractedArticle } from "../shared/types";

export interface ExporterContext {
  article: ExtractedArticle;
  articleContentNode: HTMLElement;
}

export interface ExporterPermissionResult {
  ok: boolean;
  error?: string;
}

export interface ExporterDefinition {
  format: ExportFormat;
  ensureReady?: (context: ExporterContext) => Promise<ExporterPermissionResult>;
  run: (context: ExporterContext) => Promise<ExportResult>;
}

let printPdfModulePromise: Promise<typeof import("../exporters/export-print-pdf")> | undefined;
let imagePdfModulePromise: Promise<typeof import("../exporters/export-image-pdf")> | undefined;
let longImageModulePromise: Promise<typeof import("../exporters/export-long-image")> | undefined;
let offlineEpubModulePromise: Promise<typeof import("../exporters/export-epub")> | undefined;

async function loadPrintPdfModule() {
  printPdfModulePromise ??= import("../exporters/export-print-pdf");
  return printPdfModulePromise;
}

async function loadImagePdfModule() {
  imagePdfModulePromise ??= import("../exporters/export-image-pdf");
  return imagePdfModulePromise;
}

async function loadLongImageModule() {
  longImageModulePromise ??= import("../exporters/export-long-image");
  return longImageModulePromise;
}

async function loadOfflineEpubModule() {
  offlineEpubModulePromise ??= import("../exporters/export-epub");
  return offlineEpubModulePromise;
}

async function ensureEpubPermission(): Promise<ExporterPermissionResult> {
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

const EXPORTERS: Record<ExportFormat, ExporterDefinition> = {
  "print-pdf": {
    format: "print-pdf",
    run: async () => {
      const { exportPrintPdf } = await loadPrintPdfModule();
      return exportPrintPdf();
    }
  },
  "image-pdf": {
    format: "image-pdf",
    run: async ({ articleContentNode, article }) => {
      const { exportImagePdf } = await loadImagePdfModule();
      return exportImagePdf(articleContentNode, article.title);
    }
  },
  "long-image": {
    format: "long-image",
    run: async ({ articleContentNode, article }) => {
      const { exportLongImage } = await loadLongImageModule();
      return exportLongImage(articleContentNode, article.title);
    }
  },
  "epub-offline": {
    format: "epub-offline",
    ensureReady: async () => ensureEpubPermission(),
    run: async ({ article }) => {
      const { exportOfflineEpub } = await loadOfflineEpubModule();
      return exportOfflineEpub(article);
    }
  }
};

export function getExporterDefinition(format: ExportFormat): ExporterDefinition {
  return EXPORTERS[format];
}
