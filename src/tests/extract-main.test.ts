import { describe, expect, it } from "vitest";
import { extractMainFromDocument } from "../content/extract-main";

describe("extract main", () => {
  it("uses x status v2 extraction with canonical template output", () => {
    document.title = "A User on X";
    document.body.innerHTML = `
      <article data-testid="tweet">
        <a href="/sample_user/status/1234567890">status</a>
        <div data-testid="User-Name">
          <span>Sample User</span>
          <span>@sample_user</span>
          <svg data-testid="icon-verified"></svg>
        </div>
        <img src="https://pbs.twimg.com/profile_images/avatar.jpg" />
        <time datetime="2026-03-01T08:30:00.000Z"></time>
        <div data-testid="tweetText">第一行<br/>第二行</div>
        <img src="https://pbs.twimg.com/media/ABC123?format=jpg&name=small" alt="图像" />
      </article>
    `;

    const result = extractMainFromDocument(document, "https://x.com/sample_user/status/1234567890");
    expect(result.ok).toBe(true);
    expect(result.data?.siteName).toBe("X");
    expect(result.data?.extractorId).toBe("x-status-v2");
    expect(result.data?.layoutHint).toBe("site-x-v2");
    expect(result.data?.byline).toBe("@sample_user");
    expect(result.data?.contentHtml).toContain("xv2-root");
    expect(result.data?.contentHtml).toContain("xv2-avatar");
    expect(result.data?.contentHtml).not.toContain("<svg");
    expect(result.data?.imageUrls).toContain("https://pbs.twimg.com/media/ABC123?format=jpg&name=small");
    expect(result.data?.warnings.join(" ")).toContain("X 帖子专用提取逻辑（v2）");
  });

  it("uses x article v2 extraction and does not fallback to readability", () => {
    document.title = "X";
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">长文标题</div>
        <div data-testid="User-Name">
          <span>Muratcan Koylan</span>
          <span>@koylanai</span>
        </div>
        <img src="https://pbs.twimg.com/profile_images/avatar.jpg" />
        <time datetime="2026-02-21T19:07:03.000Z"></time>
        <a href="/koylanai/article/2025286163641118915/media/2021"><img src="https://pbs.twimg.com/media/HBs0kdEW0AA-pM0?format=jpg&name=900x900" alt="图像" /></a>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-unstyled"><span data-text="true">这是第一段正文，长度足够用于测试。为了命中阈值，这里继续补充更多内容，覆盖多个句子并保持自然行文。</span></div>
          <div data-block="true" class="longform-header-two"><span data-text="true">小节标题</span></div>
          <div data-block="true" class="longform-unordered-list-item"><span data-text="true">要点 A</span></div>
          <div data-block="true" class="longform-unordered-list-item"><span data-text="true">要点 B</span></div>
          <div data-block="true" class="longform-unstyled"><span data-text="true">继续正文，补充更多信息，确保不会触发短文本失败。这里再增加一段解释：系统会优先抓取长文结构化节点，并映射为稳定的阅读模板。</span></div>
          <div data-block="true" class="longform-unstyled">
            <a href="/another/status/888"><span>引用卡片标题</span></a>
            <time datetime="2026-02-20T10:00:00.000Z"></time>
            <img src="https://pbs.twimg.com/media/QUOTE123?format=jpg&name=small" alt="图像" />
          </div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/koylanai/article/2025286163641118915");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-article-v2");
    expect(result.data?.layoutHint).toBe("site-x-v2");
    expect(result.data?.contentHtml).toContain("xv2-title");
    expect(result.data?.contentHtml).toContain("xv2-quote-card");
    expect(result.data?.contentHtml).not.toContain("Readability");
    expect(result.data?.warnings.join(" ")).toContain("X 长文专用提取逻辑（v2）");
    expect(result.data?.imageUrls).toContain("https://pbs.twimg.com/media/HBs0kdEW0AA-pM0?format=jpg&name=900x900");
    expect(result.data?.imageUrls).toContain("https://pbs.twimg.com/media/QUOTE123?format=jpg&name=small");
  });

  it("fails x article extraction when reliable anchors are missing", () => {
    document.title = "X";
    document.body.innerHTML = `
      <main>
        <h1>登录</h1>
        <p>注册以继续阅读</p>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://x.com/user/article/111");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("无法稳定提取正文");
  });

  it("resolves relative asset urls with base href for arxiv html", () => {
    document.title = "arXiv";
    document.head.innerHTML = "<base href=\"/html/2602.16819v1/\" />";
    document.body.innerHTML = `
      <article class="ltx_document">
        <p>${"A".repeat(420)}</p>
        <img src="x1.png" />
      </article>
    `;

    const result = extractMainFromDocument(document, "https://arxiv.org/html/2602.16819v1");
    expect(result.ok).toBe(true);
    expect(result.data?.imageUrls).toContain("https://arxiv.org/html/2602.16819v1/x1.png");
    expect(result.data?.layoutHint).toBe("site-arxiv");
    expect(result.data?.extractorId).toBe("generic");
  });
});
