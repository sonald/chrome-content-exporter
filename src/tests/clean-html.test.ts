import { describe, expect, it } from "vitest";
import { cleanAndNormalizeHtml } from "../content/clean-html";

describe("clean html", () => {
  it("removes dangerous tags and normalizes urls", () => {
    const rawHtml = `
      <script>alert(1)</script>
      <nav>top nav</nav>
      <h1>Title</h1>
      <p>hello <a href="/next">next</a></p>
      <img src="/image.png" />
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://example.com/post");

    expect(result.contentHtml).not.toContain("<script");
    expect(result.contentHtml).not.toContain("<nav");
    expect(result.contentHtml).toContain("https://example.com/next");
    expect(result.imageUrls).toContain("https://example.com/image.png");
    expect(result.textContent).toContain("Title");
  });

  it("enforces x template whitelist for x-v2 extractors", () => {
    const rawHtml = `
      <article class="xv2-root" data-source-type="status">
        <button onclick="alert(1)">bad</button>
        <svg viewBox="0 0 10 10"><path d="M0 0 L1 1" /></svg>
        <p class="xv2-paragraph"><strong>正文</strong> <a href="/status/1" style="color:red">链接</a> <em>强调</em></p>
        <div class="xv2-translation" data-kind="translation"><u>译文</u> <sup>1</sup></div>
        <aside class="xv2-embed-post" data-kind="embed-post">embed</aside>
        <img src="/media/one.jpg" style="width:1000px" />
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://x.com/demo/status/1", {
      siteName: "X",
      extractorId: "x-status-v2",
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("xv2-root");
    expect(result.contentHtml).toContain("data-source-type=\"status\"");
    expect(result.contentHtml).not.toContain("<button");
    expect(result.contentHtml).not.toContain("<svg");
    expect(result.contentHtml).not.toContain("style=");
    expect(result.contentHtml).toContain("<strong>正文</strong>");
    expect(result.contentHtml).toContain("<em>强调</em>");
    expect(result.contentHtml).toContain("data-kind=\"translation\"");
    expect(result.contentHtml).toContain("data-kind=\"embed-post\"");
    expect(result.contentHtml).toContain("https://x.com/status/1");
    expect(result.imageUrls).toEqual(["https://x.com/media/one.jpg"]);
  });
});
