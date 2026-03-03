import { describe, expect, it } from "vitest";
import { extractWithSiteAdapters } from "../content/site-adapters";

describe("site adapters", () => {
  it("matches arxiv content container", () => {
    document.body.innerHTML = `
      <main>
        <div class="ltx_document">
          <h1>Paper Title</h1>
          <p>Paragraph 1</p>
          <p>Paragraph 2</p>
        </div>
      </main>
    `;

    const result = extractWithSiteAdapters(document, "https://arxiv.org/html/1234.5678");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("arXiv");
    expect(result?.title).toContain("Paper Title");
  });

  it("falls back to generic article selector", () => {
    document.body.innerHTML = `
      <article>
        <h1>Blog Title</h1>
        <p>First paragraph.</p>
        <p>Second paragraph.</p>
      </article>
    `;

    const result = extractWithSiteAdapters(document, "https://example.com/blog/post");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("example.com");
    expect(result?.contentElement.tagName.toLowerCase()).toBe("article");
  });
});
