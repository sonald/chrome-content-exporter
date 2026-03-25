import { describe, expect, it, vi } from "vitest";
import { getExporterDefinition } from "../reader/exporter-registry";
import type { ExtractedArticle } from "../shared/types";

const baseArticle: ExtractedArticle = {
  sessionId: "session",
  sourceUrl: "https://example.com/post",
  title: "Demo",
  contentHtml: "<p>demo</p>",
  textContent: "demo",
  imageUrls: [],
  warnings: [],
  createdAt: Date.now()
};

describe("exporter registry", () => {
  it("returns exporters by format", () => {
    expect(getExporterDefinition("print-pdf").format).toBe("print-pdf");
    expect(getExporterDefinition("epub-offline").format).toBe("epub-offline");
  });

  it("checks epub permissions through the registry", async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const request = vi.fn().mockResolvedValue(false);
    (globalThis as unknown as { chrome: typeof chrome }).chrome = {
      permissions: {
        contains,
        request
      }
    } as typeof chrome;

    const exporter = getExporterDefinition("epub-offline");
    const ready = await exporter.ensureReady?.({
      article: baseArticle,
      articleContentNode: document.createElement("div")
    });

    expect(contains).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    expect(ready).toEqual({
      ok: false,
      error: "需要授权站点访问权限，才能下载图片并打包离线 EPUB。"
    });
  });
});
