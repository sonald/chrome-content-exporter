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

  it("prunes quarto toc and margin citations from generic article layouts", () => {
    document.body.innerHTML = `
      <main class="content page-columns" id="quarto-document-content">
        <header>
          <h1>How LLMs Scaled from 512 to 2M Context</h1>
        </header>
        <nav id="TOC" role="doc-toc">
          <h2>Contents</h2>
          <ul>
            <li><a href="#introduction">Introduction</a></li>
            <li><a href="#rope">RoPE</a></li>
          </ul>
        </nav>
        <section id="introduction" class="level2 page-columns">
          <h2>Introduction</h2>
          <p>${"This introduction explains why long-context language models matter. ".repeat(8)}</p>
          <div class="no-row-height column-margin column-container">
            <div class="csl-entry">Vaswani et al. 2017. Attention Is All You Need.</div>
          </div>
          <p>${"A second paragraph keeps the main content clearly above the extraction threshold. ".repeat(8)}</p>
        </section>
      </main>
    `;

    const result = extractWithSiteAdapters(document, "https://example.com/posts/rope-context-extension");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("example.com");
    expect(result?.contentElement.textContent).toContain("How LLMs Scaled from 512 to 2M Context");
    expect(result?.contentElement.textContent).toContain("This introduction explains why long-context language models matter.");
    expect(result?.contentElement.textContent).not.toContain("Contents");
    expect(result?.contentElement.textContent).not.toContain("Vaswani et al. 2017");
    expect(result?.warnings.join(" ")).toContain("已移除目录/边栏节点");
  });

  it("prunes thinking machines toc and inline sidenotes from article bodies", () => {
    document.body.innerHTML = `
      <article class="content">
        <h1>On-Policy Distillation</h1>
        <nav id="left-toc" class="left-toc" aria-label="Table of contents">
          <ul class="toc-list">
            <li><a href="#introduction">Introduction</a></li>
            <li><a href="#implementation">Implementation</a></li>
          </ul>
        </nav>
        <p id="introduction">
          ${"Distillation combines dense supervision with strong student performance. ".repeat(8)}
          <label for="sn1" class="sidenote-number"></label>
          <input type="checkbox" id="sn1" class="margin-toggle" />
          <span class="sidenote">A side note that should not be exported with the main text.</span>
        </p>
        <p>${"Another paragraph ensures the article remains long enough after rail pruning. ".repeat(8)}</p>
      </article>
    `;

    const result = extractWithSiteAdapters(document, "https://thinkingmachines.ai/blog/on-policy-distillation/");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("thinkingmachines.ai");
    expect(result?.contentElement.tagName.toLowerCase()).toBe("article");
    expect(result?.contentElement.textContent).toContain("On-Policy Distillation");
    expect(result?.contentElement.textContent).toContain("Distillation combines dense supervision");
    expect(result?.contentElement.textContent).not.toContain("Implementation");
    expect(result?.contentElement.textContent).not.toContain("A side note that should not be exported");
    expect(result?.warnings.join(" ")).toContain("已移除目录/边栏节点");
  });

  it("keeps figures tables and code blocks in wide layouts without side rails", () => {
    document.body.innerHTML = `
      <article class="page-columns">
        <h1>Wide Layout Without Sidebars</h1>
        <p>${"This article uses a wide layout but all of these blocks are part of the main content. ".repeat(8)}</p>
        <figure>
          <img src="https://example.com/chart.png" alt="chart" />
          <figcaption>Important figure caption</figcaption>
        </figure>
        <pre><code>print("keep this code block")</code></pre>
        <table>
          <tbody>
            <tr><td>Retain</td><td>Table</td></tr>
          </tbody>
        </table>
        <p>${"The closing paragraph confirms the document should survive generic extraction untouched. ".repeat(8)}</p>
      </article>
    `;

    const result = extractWithSiteAdapters(document, "https://example.com/posts/wide-layout");
    expect(result).not.toBeNull();
    expect(result?.siteName).toBe("example.com");
    expect(result?.contentElement.querySelector("figure figcaption")?.textContent).toContain("Important figure caption");
    expect(result?.contentElement.querySelector("pre code")?.textContent).toContain("keep this code block");
    expect(result?.contentElement.querySelector("table td")?.textContent).toContain("Retain");
    expect(result?.contentElement.textContent).toContain("The closing paragraph confirms");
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
