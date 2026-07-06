import { describe, expect, it } from "vitest";
import {
  cleanAndNormalizeHtml,
  MEDIUM_POST_PROCESS_POLICY,
  OPENAI_POST_PROCESS_POLICY,
  X_POST_PROCESS_POLICY
} from "../content/clean-html";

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

  it("renders latex delimiters into mathml while leaving code samples untouched", () => {
    const rawHtml = `
      <p>Inline math \\(a^2 + b^2 = c^2\\) should render.</p>
      <p>Display math:</p>
      <p>\\[\\frac{\\partial L}{\\partial c} = \\frac{1}{a}\\]</p>
      <pre><code>literal \\(do_not_render\\)</code></pre>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://example.com/post", {
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("ce-math-inline");
    expect(result.contentHtml).toContain("ce-math-display");
    expect(result.contentHtml).toContain("<math");
    expect(result.contentHtml).toContain("<mfrac>");
    expect(result.contentHtml).not.toContain("\\[\\frac{\\partial L}{\\partial c}");
    expect(result.contentHtml).toContain("literal \\(do_not_render\\)");
  });

  it("keeps generic hljs spans and immersive translation wrappers", () => {
    const rawHtml = `
      <p>
        Async deserves care.
        <font class="notranslate immersive-translate-target-wrapper" lang="zh-CN">
          <br>
          <font class="notranslate immersive-translate-target-translation-block-wrapper" data-immersive-translate-translation-element-mark="1">
            <font class="notranslate immersive-translate-target-inner">异步值得认真对待。</font>
          </font>
        </font>
      </p>
      <pre><code class="language-py hljs language-python"><span class="hljs-keyword">while</span> <span class="hljs-literal">True</span>:</code></pre>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://yoric.github.io/post/quite-a-few-words-about-async/", {
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("immersive-translate-target-wrapper");
    expect(result.contentHtml).toContain("immersive-translate-target-translation-block-wrapper");
    expect(result.contentHtml).toContain("data-immersive-translate-translation-element-mark=\"1\"");
    expect(result.contentHtml).toContain("hljs-keyword");
    expect(result.contentHtml).toContain("hljs-literal");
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
      policy: X_POST_PROCESS_POLICY,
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

  it("keeps sanitized mathml for x and medium template policies", () => {
    const rawHtml = `
      <article class="xv2-root" data-source-type="article">
        <p class="xv2-paragraph">Policy \\(\\nabla_\\theta J(\\theta) = 1\\) update.</p>
        <p class="xv2-paragraph">
          <span class="ce-math ce-math-display" data-tex="x=1">
            <math display="block"><mrow><mi>x</mi><mo>=</mo><mn>1</mn></mrow><annotation encoding="application/x-tex">raw-annotation-tex</annotation></math>
          </span>
        </p>
      </article>
    `;

    const xResult = cleanAndNormalizeHtml(rawHtml, "https://x.com/demo/article/1", {
      policy: X_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(xResult.contentHtml).toContain("ce-math-inline");
    expect(xResult.contentHtml).toContain("ce-math-display");
    expect(xResult.contentHtml).toContain("<math");
    expect(xResult.contentHtml).toContain("<mi>x</mi>");
    expect(xResult.contentHtml).not.toContain("<annotation");
    expect(xResult.contentHtml).not.toContain("raw-annotation-tex");

    const mediumResult = cleanAndNormalizeHtml(rawHtml.replace(/xv2-/g, "mdv1-"), "https://medium.com/@demo/post", {
      policy: MEDIUM_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(mediumResult.contentHtml).toContain("ce-math-inline");
    expect(mediumResult.contentHtml).toContain("ce-math-display");
    expect(mediumResult.contentHtml).toContain("<math");
    expect(mediumResult.contentHtml).not.toContain("<annotation");
    expect(mediumResult.contentHtml).not.toContain("raw-annotation-tex");
  });

  it("does not render latex delimiters inside code or dollar amounts", () => {
    const rawHtml = `
      <article>
        <p>Price is $19.99 and should stay text.</p>
        <pre><code>literal \\(do_not_render\\)</code></pre>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://example.com/post", {
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("Price is $19.99");
    expect(result.contentHtml).toContain("literal \\(do_not_render\\)");
    expect(result.contentHtml).not.toContain("do_not_render</mi>");
  });

  it("keeps sanitized inline styles only inside x code blocks", () => {
    const rawHtml = `
      <article class="xv2-root" data-source-type="article">
        <div class="xv2-code-block">
          <pre class="xv2-code"><code><span class="token keyword" style="color: rgb(168, 85, 247); position: fixed;">CREATE</span></code></pre>
        </div>
        <p class="xv2-paragraph"><span style="color: red;">正文</span></p>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://x.com/demo/article/1", {
      policy: X_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("color: rgb(168, 85, 247)");
    expect(result.contentHtml).not.toContain("position: fixed");
    expect(result.contentHtml).not.toContain("<span style=\"color: red;\">正文</span>");
  });

  it("removes openai keep-reading area and inline styles", () => {
    const rawHtml = `
      <article>
        <div>
          <h1>Harness engineering</h1>
          <p>正文第一段。</p>
          <img src="/hero.png" style="color:transparent" />
        </div>
        <div>
          <h2>Keep reading</h2>
          <div style="aspect-ratio:1/1"></div>
          <a href="/index/view-all/">View all</a>
          <a href="/index/inside-openai/">Inside OpenAI’s in-house data agent</a>
        </div>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://openai.com/index/harness-engineering/", {
      policy: OPENAI_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("Harness engineering");
    expect(result.contentHtml).not.toContain("Keep reading");
    expect(result.contentHtml).not.toContain("View all");
    expect(result.contentHtml).not.toContain("aspect-ratio");
    expect(result.contentHtml).not.toContain("style=");
    expect(result.imageUrls).toContain("https://openai.com/hero.png");
  });

  it("unwraps nextjs optimized image urls into stable origin assets", () => {
    const rawHtml = `
      <article>
        <p>${"A".repeat(180)}</p>
        <figure>
          <img
            src="/_next/image?url=https%3A%2F%2Fwww-cdn.anthropic.com%2Fimages%2F4zrzovbb%2Fwebsite%2Fd6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png&w=3840&q=75"
            srcset="/_next/image?url=https%3A%2F%2Fwww-cdn.anthropic.com%2Fimages%2F4zrzovbb%2Fwebsite%2Fd6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png&w=1920&q=75 1x, /_next/image?url=https%3A%2F%2Fwww-cdn.anthropic.com%2Fimages%2F4zrzovbb%2Fwebsite%2Fd6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png&w=3840&q=75 2x"
          />
        </figure>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://www.anthropic.com/engineering/claude-code-auto-mode", {
      minTextLength: 1
    });

    expect(result.contentHtml).toContain(
      "https://www-cdn.anthropic.com/images/4zrzovbb/website/d6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png"
    );
    expect(result.contentHtml).not.toContain("/_next/image?");
    expect(result.contentHtml).not.toContain("srcset=");
    expect(result.imageUrls).toEqual([
      "https://www-cdn.anthropic.com/images/4zrzovbb/website/d6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png"
    ]);
  });

  it("enforces medium template whitelist for medium-v1 extractor", () => {
    const rawHtml = `
      <article class="mdv1-root">
        <header class="mdv1-header">
          <h1 class="mdv1-title">Title</h1>
          <div class="mdv1-translation" data-kind="translation"><strong>标题</strong></div>
        </header>
        <button>Share</button>
        <div class="mdv1-code-block"><pre class="mdv1-code"><code>print("ok")</code></pre></div>
        <figure class="mdv1-figure">
          <img src="/hero.png" style="width:1000px" />
          <figcaption class="mdv1-figcaption">caption <a href="/source">source</a></figcaption>
        </figure>
        <a class="mdv1-link-card" href="https://github.com/example/repo"><span>repo</span></a>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://medium.com/@demo/post", {
      policy: MEDIUM_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("mdv1-root");
    expect(result.contentHtml).toContain("data-kind=\"translation\"");
    expect(result.contentHtml).toContain("mdv1-code-block");
    expect(result.contentHtml).not.toContain("<button");
    expect(result.contentHtml).not.toContain("style=");
    expect(result.contentHtml).toContain("https://medium.com/source");
    expect(result.imageUrls).toEqual(["https://medium.com/hero.png"]);
  });

  it("keeps sanitized inline styles only inside medium code blocks", () => {
    const rawHtml = `
      <article class="mdv1-root">
        <div class="mdv1-code-block">
          <pre class="mdv1-code"><code><span class="hljs-number" style="color: rgb(28, 0, 207); position: fixed;">0.33</span></code></pre>
        </div>
        <p class="mdv1-paragraph"><span style="color: red;">正文</span></p>
      </article>
    `;

    const result = cleanAndNormalizeHtml(rawHtml, "https://medium.com/@demo/post", {
      policy: MEDIUM_POST_PROCESS_POLICY,
      minTextLength: 1
    });

    expect(result.contentHtml).toContain("color: rgb(28, 0, 207)");
    expect(result.contentHtml).not.toContain("position: fixed");
    expect(result.contentHtml).not.toContain("<span style=\"color: red;\">正文</span>");
  });
});
