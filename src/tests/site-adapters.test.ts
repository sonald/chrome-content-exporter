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

  it("matches karpathy blog post content and published date", () => {
    document.body.innerHTML = `
      <div class="post">
        <header class="post-header">
          <h1>microgpt</h1>
          <p class="meta">Feb 12, 2026</p>
        </header>
        <article class="post-content">
          <p>${"A compact GPT implementation explained line by line. ".repeat(12)}</p>
          <pre>print("microgpt")</pre>
        </article>
      </div>
    `;

    const result = extractWithSiteAdapters(document, "https://karpathy.github.io/2026/02/12/microgpt/");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("Andrej Karpathy blog");
    expect(result?.publishedTime).toBe("Feb 12, 2026");
    expect(result?.contentElement.tagName.toLowerCase()).toBe("article");
    expect(result?.contentElement.className).toContain("post-content");
  });

  it("falls back to generic article selector", () => {
    document.body.innerHTML = `
      <article>
        <h1>Blog Title</h1>
        <p>${"First paragraph. ".repeat(20)}</p>
        <p>${"Second paragraph. ".repeat(20)}</p>
      </article>
    `;

    const result = extractWithSiteAdapters(document, "https://example.com/blog/post");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("example.com");
    expect(result?.contentElement.tagName.toLowerCase()).toBe("article");
    expect(result?.layoutHint).toBeUndefined();
  });

  it("keeps non-karpathy post-content pages on the generic hostname fallback", () => {
    document.body.innerHTML = `
      <div class="post">
        <header class="post-header">
          <h1>Generic Blog Title</h1>
          <p class="meta">Mar 1, 2026</p>
        </header>
        <article class="post-content">
          <p>${"First paragraph. ".repeat(20)}</p>
          <p>${"Second paragraph. ".repeat(20)}</p>
        </article>
      </div>
    `;

    const result = extractWithSiteAdapters(document, "https://example.com/blog/post");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("example.com");
    expect(result?.publishedTime).toBeUndefined();
    expect(result?.contentElement.className).toContain("post-content");
  });

  it("prefers a dominant blog content subtree over the page-level main container", () => {
    document.body.innerHTML = `
      <main>
        <div class="blog-content prose">
          <div>Back to Articles</div>
          <div class="not-prose">Upvote 330</div>
          <div class="not-prose">Author One Follow</div>
          <h1>The Annotated Diffusion Model</h1>
          <p>${"In this blog post, we go deeper into diffusion models. ".repeat(12)}</p>
          <pre>print("hello diffusion")</pre>
          <h2>What is a diffusion model?</h2>
          <p>${"This section explains the forward and reverse processes. ".repeat(12)}</p>
          <h2>More Articles from our Blog</h2>
          <div>Related article card</div>
          <h3>Community</h3>
          <div>Comment thread preview</div>
        </div>
      </main>
    `;

    const result = extractWithSiteAdapters(document, "https://huggingface.co/blog/annotated-diffusion");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("huggingface.co");
    expect(result?.layoutHint).toBe("site-generic-dominant");
    expect(result?.contentElement.className).toContain("blog-content");
    expect(result?.contentElement.textContent).toContain("The Annotated Diffusion Model");
    expect(result?.contentElement.textContent).not.toContain("Back to Articles");
    expect(result?.contentElement.textContent).not.toContain("Upvote 330");
    expect(result?.contentElement.textContent).not.toContain("More Articles from our Blog");
    expect(result?.contentElement.textContent).not.toContain("Community");
  });

  it("matches openai index article container", () => {
    document.body.innerHTML = `
      <main id="main">
        <article>
          <h1>Harness engineering: leveraging Codex in an agent-first world</h1>
          <p>${"A".repeat(420)}</p>
        </article>
      </main>
    `;

    const result = extractWithSiteAdapters(document, "https://openai.com/index/harness-engineering/");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("OpenAI");
    expect(result?.contentElement.tagName.toLowerCase()).toBe("article");
    expect(result?.title).toContain("Harness engineering");
  });

  it("matches medium article container", () => {
    document.head.innerHTML = `
      <meta name="author" content="Geronimo" />
    `;
    document.body.innerHTML = `
      <article>
        <h1>Training a Latent Diffusion Model From Scratch</h1>
        <p>${"A".repeat(420)}</p>
      </article>
    `;

    const result = extractWithSiteAdapters(document, "https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("Medium");
    expect(result?.contentElement.tagName.toLowerCase()).toBe("article");
    expect(result?.title).toContain("Training a Latent Diffusion Model");
  });
});
