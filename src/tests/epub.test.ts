import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildOfflineEpubBinary } from "../exporters/export-epub";
import type { ExtractedArticle } from "../shared/types";

describe("epub exporter", () => {
  it("builds a valid epub zip structure", async () => {
    const article: ExtractedArticle = {
      sessionId: "test-session",
      sourceUrl: "https://example.com/post",
      title: "Example Post",
      contentHtml: "<p>Hello<br>world</p><img src=\"https://example.com/pic.jpg\" />",
      textContent: "Hello world",
      imageUrls: ["https://example.com/pic.jpg"],
      warnings: [],
      createdAt: Date.now()
    };

    const fetcher: typeof fetch = async () => {
      const headers = new Headers({ "content-type": "image/jpeg" });
      const body = new Blob([new Uint8Array([255, 216, 255, 217])], { type: "image/jpeg" });
      return new Response(body, { status: 200, headers });
    };

    const { data } = await buildOfflineEpubBinary(article, fetcher);
    const zip = await JSZip.loadAsync(data);

    expect(zip.file("mimetype")).toBeTruthy();
    expect(zip.file("META-INF/container.xml")).toBeTruthy();
    expect(zip.file("OEBPS/content.opf")).toBeTruthy();
    expect(zip.file("OEBPS/nav.xhtml")).toBeTruthy();
    expect(zip.file("OEBPS/chapter.xhtml")).toBeTruthy();

    const chapterXhtml = await zip.file("OEBPS/chapter.xhtml")?.async("string");
    expect(chapterXhtml).toContain("<br />");
    expect(chapterXhtml).toContain("<img src=\"images/img-0001.jpg\" />");

    const imageEntries = Object.keys(zip.files).filter(
      (name) => name.startsWith("OEBPS/images/") && !zip.files[name]?.dir
    );
    expect(imageEntries.length).toBe(1);
  });

  it("serializes article MathML as XHTML-safe markup", async () => {
    const article: ExtractedArticle = {
      sessionId: "test-session",
      sourceUrl: "https://example.com/math",
      title: "Math Post",
      contentHtml: `
        <p>
          Formula
          <span class="ce-math ce-math-inline" data-tex="a/b">
            <math>
              <mfrac><mi>a</mi><mi>b</mi></mfrac>
            </math>
          </span>
          survives.
        </p>
      `,
      textContent: "Formula a/b survives.",
      imageUrls: [],
      warnings: [],
      createdAt: Date.now()
    };

    const { data } = await buildOfflineEpubBinary(article);
    const zip = await JSZip.loadAsync(data);
    const chapterXhtml = await zip.file("OEBPS/chapter.xhtml")?.async("string");

    expect(chapterXhtml).toContain("<span class=\"ce-math ce-math-inline\" data-tex=\"a/b\">");
    expect(chapterXhtml).toContain("<math xmlns=\"http://www.w3.org/1998/Math/MathML\">");
    expect(chapterXhtml).toContain("<mfrac><mi>a</mi><mi>b</mi></mfrac>");
    expect(chapterXhtml).not.toContain("<math><mfrac>");
  });
});
