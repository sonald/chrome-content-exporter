import { exportImagePdf } from "../exporters/export-image-pdf";
import { exportOfflineEpub } from "../exporters/export-epub";
import { exportLongImage } from "../exporters/export-long-image";
import { exportPrintPdf } from "../exporters/export-print-pdf";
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
    run: async () => exportPrintPdf()
  },
  "image-pdf": {
    format: "image-pdf",
    run: async ({ articleContentNode, article }) => exportImagePdf(articleContentNode, article.title)
  },
  "long-image": {
    format: "long-image",
    run: async ({ articleContentNode, article }) => exportLongImage(articleContentNode, article.title)
  },
  "epub-offline": {
    format: "epub-offline",
    ensureReady: async () => ensureEpubPermission(),
    run: async ({ article }) => exportOfflineEpub(article)
  }
};

export function getExporterDefinition(format: ExportFormat): ExporterDefinition {
  return EXPORTERS[format];
}
