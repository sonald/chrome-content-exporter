import { describe, expect, it } from "vitest";
import { extractMainFromDocumentWithRules } from "../content/extract-pipeline";

describe("extract pipeline custom removal rules", () => {
  it("removes temporary selector matches before extracting content", () => {
    document.body.innerHTML = `
      <article>
        <h1>Repairable Article</h1>
        <p>${"正文第一段。".repeat(40)}</p>
        <aside class="related">${"推荐阅读。".repeat(20)}</aside>
        <p>${"正文第二段。".repeat(40)}</p>
      </article>
    `;

    const response = extractMainFromDocumentWithRules(document, "https://example.com/blog/repairable-post", {
      temporarySelectors: ["aside.related"]
    });

    expect(response.ok).toBe(true);
    expect(response.data?.contentHtml).not.toContain("推荐阅读");
    expect(response.data?.textContent).toContain("Repairable Article");
  });
});
