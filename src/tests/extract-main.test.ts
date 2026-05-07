import { describe, expect, it } from "vitest";
import { extractMainFromDocument } from "../content/extract-pipeline";

function stripMathSourceAttrs(html: string): string {
  return html.replace(/\sdata-tex="[^"]*"/g, "");
}

function renderedXContentHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.querySelector(".xv2-content")?.innerHTML ?? html;
}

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

  it("keeps long plain status posts on the status extractor when article dom is absent", () => {
    document.title = "Long Post on X";
    document.body.innerHTML = `
      <article data-testid="tweet">
        <a href="/sample_user/status/1234567890">status</a>
        <div data-testid="User-Name">
          <span>Sample User</span>
          <span>@sample_user</span>
        </div>
        <time datetime="2026-03-01T08:30:00.000Z"></time>
        <div data-testid="tweetText">${"这是一个没有 longform 阅读态 DOM 的超长帖子。".repeat(30)}</div>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://x.com/sample_user/status/1234567890");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-status-v2");
    expect(result.data?.warnings.join(" ")).not.toContain("命中文章阅读态");
    expect(result.data?.contentHtml).toContain("xv2-paragraph");
    expect(result.data?.contentHtml).not.toContain("xv2-heading");
  });

  it("uses x article v2 extraction for status urls that render longform article dom", () => {
    document.title = "X";
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">Introducing the new full-stack vibe coding experience</div>
        <div data-testid="User-Name">
          <span>Google AI Studio</span>
          <span>@GoogleAIStudio</span>
        </div>
        <time datetime="2026-03-19T15:35:25.000Z"></time>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-header-one">
            <span data-text="true">Experience the difference, from prototypes to production apps</span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">Today, we are launching a completely upgraded vibe coding experience in Google AI Studio, designed to turn your prompts into production-ready applications.</span>
          </div>
          <div data-block="true" class="longform-unordered-list-item"><span data-text="true">Build multiplayer experiences</span></div>
          <div data-block="true" class="longform-unordered-list-item"><span data-text="true">Connect to real-world services</span></div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">Start building today with Google AI Studio and Google Antigravity.</span>
          </div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/GoogleAIStudio/status/2034654985850659149");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-article-v2");
    expect(result.data?.layoutHint).toBe("site-x-v2");
    expect(result.data?.title).toBe("Introducing the new full-stack vibe coding experience");
    expect(result.data?.contentHtml).toContain("xv2-heading");
    expect(result.data?.contentHtml).toContain("xv2-list");
    expect(result.data?.contentHtml.match(/xv2-paragraph/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(result.data?.contentHtml).not.toContain("xv2-quote-card");
    expect(result.data?.warnings.join(" ")).toContain("命中文章阅读态");
    expect(result.data?.warnings.join(" ")).toContain("X 长文专用提取逻辑（v2）");
  });

  it("uses x article v2 extraction with embed-post isolation and bilingual rendering", () => {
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
          <div data-block="true" class="longform-unstyled">
            <span data-text="true"><strong>Progressive Disclosure</strong> is the architectural pattern that keeps this system reliable. Check the <a href="https://example.com/docs">official docs</a> for implementation details and verification steps.</span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">渐进式揭示：这是支撑整个系统运转的架构模式。系统并非一次性加载全部上下文，而是按需逐层加载，避免注意力分散并提升输出稳定性。</span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">Muratcan Koylan @koylanai Dec 30, 2025 Context Engineering Skills 10x'd my project creation.</span>
            <a href="/another/status/888">Dec 30, 2025</a>
            <img src="https://pbs.twimg.com/media/QUOTE123?format=jpg&name=small" alt="图像" />
          </div>
          <article data-testid="tweet">
            <a href="/another/status/888">status</a>
            <div data-testid="User-Name">
              <span>Another User</span>
              <span>@another</span>
            </div>
            <time datetime="2026-02-20T10:00:00.000Z"></time>
            <div data-testid="tweetText"><span>Context Engineering Skills 10x'd my project creation. Embedded post summary text is long enough for extraction and stays visually separated from article paragraphs.</span></div>
            <img src="https://pbs.twimg.com/media/QUOTE123?format=jpg&name=small" alt="图像" />
          </article>
          <div data-block="true" class="longform-unordered-list-item"><span data-text="true">要点 A</span></div>
          <div data-block="true" class="longform-unordered-list-item"><span data-text="true">要点 B</span></div>
          <div data-block="true" class="longform-unstyled"><span data-text="true">继续正文，补充更多信息，确保不会触发短文本失败。这里再增加一段解释：系统会优先抓取长文结构化节点，并映射为稳定的阅读模板。</span></div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/koylanai/article/2025286163641118915");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-article-v2");
    expect(result.data?.layoutHint).toBe("site-x-v2");
    expect(result.data?.contentHtml).toContain("xv2-title");
    expect(result.data?.contentHtml).toContain("xv2-embed-post");
    expect(result.data?.contentHtml).not.toContain("xv2-quote-card");
    expect(result.data?.contentHtml).toContain("xv2-translation");
    expect(result.data?.contentHtml).toContain("xv2-translation-paragraph");
    expect(result.data?.contentHtml).toContain("<strong>Progressive Disclosure</strong>");
    expect(result.data?.contentHtml).toContain("https://example.com/docs");
    expect(result.data?.contentHtml.match(/渐进式揭示/g)?.length ?? 0).toBe(1);
    expect(result.data?.contentHtml.match(/\/another\/status\/888/g)?.length ?? 0).toBe(1);
    expect(result.data?.contentHtml).not.toContain("Readability");
    expect(result.data?.warnings.join(" ")).toContain("X 长文专用提取逻辑（v2）");
    expect(result.data?.imageUrls).toContain("https://pbs.twimg.com/media/HBs0kdEW0AA-pM0?format=jpg&name=900x900");
    expect(result.data?.imageUrls).toContain("https://pbs.twimg.com/media/QUOTE123?format=jpg&name=small");
  });

  it("renders x article formulas from bare tex without leaking duplicated source text", () => {
    document.title = "X";
    document.body.innerHTML = `
      <main>
        <div data-testid="twitterArticleReadView">
          <div data-testid="User-Name"><span>Will</span><span>@willccbb</span></div>
          <time datetime="2026-05-07T10:00:00.000Z"></time>
          <div data-testid="twitter-article-title">On-Policy Distillation</div>
          <div data-testid="twitterArticleRichTextView">
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">token 反向 KL 散度进行评分：</span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">\\nabla_\\theta J_{\\text{OPD}}(\\theta) = \\mathbb{E}_{x,\\hat{y} \\sim \\pi_\\theta(\\cdot \\mid x)} \\left[\\sum_t \\bigl(\\log \\pi_T(\\hat{y}_t \\mid \\hat{y}_{&lt;t}) - \\log \\pi_\\theta(\\hat{y}_t \\mid \\hat{y}_{&lt;t})\\bigr)\\nabla_\\theta\\log\\pi_\\theta(\\hat{y}_t \\mid \\hat{y}_{&lt;t})\\right]</span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">The advantage at each token is how much the teacher prefers this token relative to the student. This paragraph is intentionally long enough to satisfy extraction minimums and should remain normal prose after the formula.</span>
            </div>
          </div>
        </div>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://x.com/willccbb/article/2050038277454143918");

    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-article-v2");
    const contentBody = renderedXContentHtml(result.data?.contentHtml ?? "");
    expect(contentBody).toContain("ce-math-display");
    expect(contentBody).toContain("<math");
    expect(stripMathSourceAttrs(contentBody)).not.toContain("\\nabla_\\theta");
    expect(result.data?.textContent).toContain("nabla");
    expect(result.data?.textContent.match(/J_\{\\text\{OPD\}\}/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it("does not render x article prose with casual tex-like tokens as display math", () => {
    document.title = "X";
    document.body.innerHTML = `
      <main>
        <div data-testid="twitterArticleReadView">
          <div data-testid="User-Name"><span>Will</span><span>@willccbb</span></div>
          <time datetime="2026-05-07T10:00:00.000Z"></time>
          <div data-testid="twitter-article-title">Casual model notes</div>
          <div data-testid="twitterArticleRichTextView">
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">Use model_v2 in production and thanks @foo_bar for the idea. We mention \\theta casually but this is prose, not a formula.</span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">This paragraph adds enough body text so the article extractor succeeds. It should remain normal article prose after extraction, with underscores, handles, and a casual theta command preserved as ordinary text.</span>
            </div>
          </div>
        </div>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://x.com/willccbb/article/2050038277454143918");

    expect(result.ok).toBe(true);
    const contentBody = renderedXContentHtml(result.data?.contentHtml ?? "");
    expect(contentBody).not.toContain("ce-math-display");
    expect(contentBody).not.toContain("<math");
    expect(contentBody).toContain("model_v2");
    expect(contentBody).toContain("@foo_bar");
    expect(contentBody).toContain("\\theta");
  });

  it("serializes x article katex math once instead of visual and annotation layers", () => {
    document.title = "X";
    document.body.innerHTML = `
      <main>
        <div data-testid="twitterArticleReadView">
          <div data-testid="User-Name"><span>Will</span><span>@willccbb</span></div>
          <time datetime="2026-05-07T10:00:00.000Z"></time>
          <div data-testid="twitter-article-title">DRKL</div>
          <div data-testid="twitterArticleRichTextView">
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">
                Target term
                <span class="katex">
                  <span class="katex-mathml">
                    <math><semantics><mrow><msub><mi>T</mi><mi>RKL</mi></msub></mrow><annotation encoding="application/x-tex">T_{RKL}</annotation></semantics></math>
                  </span>
                  <span class="katex-html" aria-hidden="true">TRKLT_{RKL}TRKL</span>
                </span>
                is used in the decomposition.
              </span>
            </div>
            <div data-block="true" class="longform-unstyled">
              <span data-text="true">This paragraph adds enough body text so the article extractor succeeds without relying on media. The rendered math should appear only once in the reader HTML.</span>
            </div>
          </div>
        </div>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://x.com/willccbb/article/2050038277454143918");

    expect(result.ok).toBe(true);
    const contentBody = renderedXContentHtml(result.data?.contentHtml ?? "");
    expect(contentBody).toContain("ce-math-inline");
    expect(contentBody).toContain("<msub>");
    expect(contentBody).not.toContain("katex-html");
    expect(contentBody.match(/T_\{RKL\}/g)?.length ?? 0).toBe(1);
  });

  it("keeps immersive-translate wrappers and short bilingual pairs as structured translation blocks", () => {
    document.title = "X";
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">Your LLM Doesn't Write Correct Code.</div>
        <div data-testid="User-Name">
          <span>Horoshi</span>
          <span>@KatanaLarp</span>
        </div>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-header-one">
            <span data-text="true">
              Your LLM Doesn't Write Correct Code.
              <font class="notranslate immersive-translate-target-wrapper" data-immersive-translate-translation-element-mark="1">
                <font class="notranslate immersive-translate-target-translation-inline-wrapper">
                  <font class="notranslate immersive-translate-target-inner">你的 LLM 不编写正确的代码。</font>
                </font>
              </font>
            </span>
          </div>
          <div data-block="true" class="longform-unstyled"><span data-text="true">Doing a primary key lookup on 100 rows.</span></div>
          <div data-block="true" class="longform-unstyled"><span data-text="true">对100行数据进行主键查找。</span></div>
          <div data-block="true" class="longform-unstyled"><span data-text="true">SQLite takes 0.09 ms. An LLM-generated Rust rewrite takes 1,815.43 ms.</span></div>
          <div data-block="true" class="longform-unstyled"><span data-text="true">SQLite 耗时 0.09 毫秒。LLM 生成的 Rust 重写版本耗时 1,815.43 毫秒。</span></div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/KatanaLarp/article/2029928471632224486");
    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).toContain("xv2-translation-heading");
    expect(result.data?.contentHtml).toContain("xv2-translation-heading-level-1");
    expect(result.data?.contentHtml).toContain("你的 LLM 不编写正确的代码");
    expect(result.data?.contentHtml.match(/xv2-translation-paragraph/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(result.data?.contentHtml).not.toContain("immersive-translate-target-wrapper");
    expect(result.data?.contentHtml.match(/对100行数据进行主键查找/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });

  it("preserves computed bold emphasis inside immersive translate wrappers", () => {
    document.title = "X";
    document.head.innerHTML = `
      <style>
        .translation-emphasis {
          font-weight: 700;
        }
      </style>
    `;
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">The Three-Layer Hierarchy</div>
        <div data-testid="User-Name">
          <span>Rohit</span>
          <span>@rohit4verse</span>
        </div>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-header-one">
            <span data-text="true">
              The Three-Layer Hierarchy:
              <font class="notranslate immersive-translate-target-wrapper" data-immersive-translate-translation-element-mark="1">
                <font class="notranslate immersive-translate-target-translation-inline-wrapper">
                  <font class="notranslate immersive-translate-target-inner translation-emphasis">三层结构体系：</font>
                </font>
              </font>
            </span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">Layer 1: Resources (Raw Data). The source of truth. Unprocessed logs, uploads, transcripts. Immutable and timestamped.</span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">第一层：资源（原始数据）。这是事实的来源。未经处理的日志、上传文件、转录文本。不可更改且带有时间戳。</span>
          </div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/rohit4verse/article/2012925228159295810");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("x-article-v2");
    expect(result.data?.contentHtml).toContain("xv2-translation-heading");
    expect(result.data?.contentHtml).toContain("<strong>三层结构体系：</strong>");
    expect(result.data?.contentHtml).not.toContain("translation-emphasis");
  });

  it("renders inferred x article code blocks with separated language headers", () => {
    document.title = "X";
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">Code example</div>
        <div data-testid="User-Name">
          <span>Horoshi</span>
          <span>@KatanaLarp</span>
        </div>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">In SQLite, when you declare a table as:</span>
          </div>
          <div data-block="true" class="longform-unstyled code-shell">
            <span data-text="true">sql</span>
            <button type="button">Copy</button>
            <span data-text="true">CREATE TABLE test (id INTEGER PRIMARY KEY, name TEXT, value REAL);</span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">the column id becomes an alias for the internal rowid.</span>
          </div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/KatanaLarp/article/2029928471632224486");
    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).toContain("xv2-code-block");
    expect(result.data?.contentHtml).toContain("xv2-code-header");
    expect(result.data?.contentHtml).toContain(">sql<");
    expect(result.data?.contentHtml).toContain("CREATE TABLE test");
    expect(result.data?.contentHtml).not.toContain("sqlCREATE TABLE");
  });

  it("preserves safe syntax-highlight spans inside real code blocks", () => {
    document.title = "X";
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">Code example</div>
        <div data-testid="User-Name">
          <span>Horoshi</span>
          <span>@KatanaLarp</span>
        </div>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">This article includes a highlighted code example and enough prose to satisfy the extraction minimum length without relying on media blocks alone.</span>
          </div>
          <div data-block="true" class="longform-code-block">
            <pre data-language="sql"><code><span class="token keyword" style="color: rgb(168, 85, 247)">CREATE</span> <span class="token keyword" style="color: rgb(168, 85, 247)">TABLE</span> test;</code></pre>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">The highlighted SQL keywords should remain colored after export, while non-code content should still go through the existing safe normalization path.</span>
          </div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/KatanaLarp/article/2029928471632224486");
    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).toContain("token keyword");
    expect(result.data?.contentHtml).toContain("style=\"color: rgb(168, 85, 247)\"");
    expect(result.data?.contentHtml).toContain(">CREATE<");
  });

  it("does not turn prose with inline code references into code blocks", () => {
    document.title = "X";
    document.body.innerHTML = `
      <div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">Code example</div>
        <div data-testid="User-Name">
          <span>Horoshi</span>
          <span>@KatanaLarp</span>
        </div>
        <div data-testid="twitterArticleRichTextView">
          <div data-block="true" class="longform-unstyled">
            <span data-text="true"># \`where.c\`, in \`whereScanInit()\` if( iColumn==pIdx-&gt;pTable-&gt;iPKey ){ iColumn = XN_ROWID; }</span>
          </div>
          <div data-block="true" class="longform-unstyled">
            <span data-text="true">The line above converts a named column reference to XN_ROWID when it matches the table primary key.</span>
          </div>
        </div>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://x.com/KatanaLarp/article/2029928471632224486");
    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).not.toContain("xv2-code-block");
    expect(result.data?.contentHtml).toContain("whereScanInit");
    expect(result.data?.contentHtml).toContain("XN_ROWID");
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

  it("uses karpathy blog adapter metadata on jekyll-style posts", () => {
    document.title = "microgpt";
    document.body.innerHTML = `
      <header class="site-header">
        <a class="site-title" href="/">Andrej Karpathy blog</a>
        <nav><a href="/about/">About</a></nav>
      </header>
      <div class="post">
        <header class="post-header">
          <h1>microgpt</h1>
          <p class="meta">Feb 12, 2026</p>
        </header>
        <article class="post-content">
          <p>${"This is a brief guide to my new art project microgpt. ".repeat(12)}</p>
          <p>Gradient rule \\(\\frac{\\partial L}{\\partial c} = \\frac{1}{a}\\).</p>
          <div class="language-python highlighter-rouge">
            <div class="highlight">
              <pre class="highlight"><code><span class="k">print</span><span class="p">(</span><span class="s">"microgpt"</span><span class="p">)</span></code></pre>
            </div>
          </div>
        </article>
      </div>
    `;

    const result = extractMainFromDocument(document, "https://karpathy.github.io/2026/02/12/microgpt/");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("generic");
    expect(result.data?.siteName).toBe("Andrej Karpathy blog");
    expect(result.data?.publishedTime).toBe("Feb 12, 2026");
    expect(result.data?.title).toBe("microgpt");
    expect(result.data?.contentHtml).toContain("ce-math-inline");
    expect(result.data?.contentHtml).toContain("<math");
    expect(result.data?.contentHtml).toContain("language-python");
    expect(result.data?.contentHtml).toContain('class="k"');
    expect(result.data?.contentHtml).toContain(">print<");
    expect(result.data?.contentHtml).toContain(">\"microgpt\"<");
    expect(result.data?.contentHtml).not.toContain("About");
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

  it("uses the dominant generic container path for article-heavy pages without a semantic article tag", () => {
    document.title = "The Annotated Diffusion Model";
    document.body.innerHTML = `
      <main>
        <div class="blog-content prose">
          <div>Back to Articles</div>
          <div class="not-prose">Upvote 330</div>
          <div class="not-prose">Niels Rogge nielsr Follow Kashif Rasul kashif Follow</div>
          <h1>The Annotated Diffusion Model</h1>
          <p>${"In this blog post, we'll take a deeper look into diffusion models. ".repeat(14)}</p>
          <pre>from torch import nn\nprint("hello diffusion")</pre>
          <h2>What is a diffusion model?</h2>
          <p>${"A neural network learns to gradually denoise data starting from pure noise. ".repeat(14)}</p>
          <figure>
            <img src="/assets/cover.png" alt="cover" />
            <figcaption>Diffusion overview.</figcaption>
          </figure>
          <h2>More Articles from our Blog</h2>
          <div>
            <h3>LoRA training scripts of the world, unite!</h3>
            <p>Related article card</p>
          </div>
          <h3>Community</h3>
          <div>
            <p>Comment thread preview</p>
          </div>
        </div>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://huggingface.co/blog/annotated-diffusion");
    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("generic");
    expect(result.data?.layoutHint).toBe("site-generic-dominant");
    expect(result.data?.title).toBe("The Annotated Diffusion Model");
    expect(result.data?.contentHtml).toContain("What is a diffusion model?");
    expect(result.data?.contentHtml).toContain("from torch import nn");
    expect(result.data?.contentHtml).toContain("https://huggingface.co/assets/cover.png");
    expect(result.data?.contentHtml).not.toContain("Back to Articles");
    expect(result.data?.contentHtml).not.toContain("Upvote 330");
    expect(result.data?.contentHtml).not.toContain("More Articles from our Blog");
    expect(result.data?.contentHtml).not.toContain("Community");
    expect(result.data?.contentHtml).not.toContain("Comment thread preview");
    expect(result.data?.imageUrls).toContain("https://huggingface.co/assets/cover.png");
  });

  it("uses openai adapter and strips keep-reading style-heavy section", () => {
    document.title = "Harness engineering: leveraging Codex in an agent-first world | OpenAI";
    document.body.innerHTML = `
      <main id="main">
        <article>
          <div>
            <h1>Harness engineering: leveraging Codex in an agent-first world</h1>
            <button>Listen to article</button>
            <p>${"A".repeat(460)}</p>
            <img src="/hero.png" style="color:transparent" />
          </div>
          <div>
            <h2>Keep reading</h2>
            <div style="aspect-ratio:1/1"></div>
            <a href="/index/view-all/">View all</a>
            <a href="/index/some-related-post/">Related post</a>
          </div>
        </article>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://openai.com/index/harness-engineering/");
    expect(result.ok).toBe(true);
    expect(result.data?.siteName).toBe("OpenAI");
    expect(result.data?.contentHtml).toContain("Harness engineering");
    expect(result.data?.contentHtml).not.toContain("Keep reading");
    expect(result.data?.contentHtml).not.toContain("View all");
    expect(result.data?.contentHtml).not.toContain("aspect-ratio");
    expect(result.data?.contentHtml).not.toContain("Listen to article");
    expect(result.data?.contentHtml).not.toContain("style=");
    expect(result.data?.imageUrls).toContain("https://openai.com/hero.png");
  });

  it("normalizes anthropic nextjs image assets to their original cdn urls", () => {
    document.title = "Claude Code auto mode: a safer way to skip permissions | Anthropic";
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Claude Code auto mode: a safer way to skip permissions</h1>
          <p>${"Anthropic auto mode article body. ".repeat(30)}</p>
          <figure>
            <img
              src="/_next/image?url=https%3A%2F%2Fwww-cdn.anthropic.com%2Fimages%2F4zrzovbb%2Fwebsite%2Fd6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png&w=3840&q=75"
              srcset="/_next/image?url=https%3A%2F%2Fwww-cdn.anthropic.com%2Fimages%2F4zrzovbb%2Fwebsite%2Fd6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png&w=1920&q=75 1x, /_next/image?url=https%3A%2F%2Fwww-cdn.anthropic.com%2Fimages%2F4zrzovbb%2Fwebsite%2Fd6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png&w=3840&q=75 2x"
            />
          </figure>
        </article>
      </main>
    `;

    const result = extractMainFromDocument(document, "https://www.anthropic.com/engineering/claude-code-auto-mode");
    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).toContain(
      "https://www-cdn.anthropic.com/images/4zrzovbb/website/d6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png"
    );
    expect(result.data?.contentHtml).not.toContain("/_next/image?");
    expect(result.data?.imageUrls).toContain(
      "https://www-cdn.anthropic.com/images/4zrzovbb/website/d6b34bdb92808fd5739e4d14340a1752d5607dda-1920x1920.png"
    );
  });

  it("uses medium v1 extraction with semantic renderer output", () => {
    document.title = "Training a Latent Diffusion Model From Scratch | Medium";
    document.head.innerHTML = `
      <meta name="author" content="Geronimo" />
      <meta property="article:published_time" content="2025-06-15T06:44:34.154Z" />
      <meta property="og:description" content="A Hands-On Journey" />
    `;
    document.body.innerHTML = `
      <article>
        <h1>
          Training a Latent Diffusion Model From Scratch
          <span class="notranslate immersive-translate-target-wrapper" data-immersive-translate-translation-element-mark="1">
            <span class="notranslate immersive-translate-target-inner">从零开始训练潜在扩散模型</span>
          </span>
        </h1>
        <h2>A Hands-On Journey</h2>
        <p>Diffusion models amazed me, but I didn’t understand how they worked.</p>
        <p>扩散模型让我惊叹，但我并不真正理解它们的工作方式。</p>
        <figure>
          <button type="button">Press enter or click to view image in full size</button>
          <img src="/images/cover.png" alt="cover" />
          <figcaption>
            Samples of the model.
            <span class="notranslate immersive-translate-target-wrapper" data-immersive-translate-translation-element-mark="1">
              <span class="notranslate immersive-translate-target-inner">模型样本图。</span>
            </span>
          </figcaption>
        </figure>
        <p>I will refer to <code>PIL_to_latent</code> later in this article.</p>
        <pre>from PIL import Image\nprint("hello")</pre>
        <blockquote><p>What is diffusion?</p></blockquote>
        <a href="https://github.com/geronimi73/Hana">
          <h2>GitHub - geronimi73/Hana</h2>
          <h3>A Sana-like text-to-image model trained from scratch.</h3>
          <p>github.com</p>
        </a>
        <p>If you liked this blog post, make me happy by clapping.</p>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://medium.com/@geronimo7/training-a-latent-diffusion-model-from-scratch-897c7b77ece9");
    expect(result.ok).toBe(true);
    expect(result.data?.siteName).toBe("Medium");
    expect(result.data?.extractorId).toBe("medium-v1");
    expect(result.data?.layoutHint).toBe("site-medium");
    expect(result.data?.byline).toBe("Geronimo");
    expect(result.data?.publishedTime).toBe("2025-06-15T06:44:34.154Z");
    expect(result.data?.contentHtml).toContain("mdv1-root");
    expect(result.data?.contentHtml).toContain("mdv1-title");
    expect(result.data?.contentHtml).toContain("mdv1-translation-title");
    expect(result.data?.contentHtml).toContain("mdv1-translation-paragraph");
    expect(result.data?.contentHtml).toContain("mdv1-figure");
    expect(result.data?.contentHtml).toContain("mdv1-figcaption");
    expect(result.data?.contentHtml).toContain("模型样本图");
    expect(result.data?.contentHtml).toContain("mdv1-code-block");
    expect(result.data?.contentHtml.match(/mdv1-code-block/g)?.length ?? 0).toBe(1);
    expect(result.data?.contentHtml).toContain("from PIL import Image");
    expect(result.data?.contentHtml).toContain("PIL_to_latent");
    expect(result.data?.contentHtml).toContain("mdv1-link-card");
    expect(result.data?.contentHtml).not.toContain("make me happy by clapping");
    expect(result.data?.imageUrls).toContain("https://medium.com/images/cover.png");
    expect(result.data?.warnings.join(" ")).toContain("Medium 文章专用提取逻辑（v1）");
  });

  it("preserves medium code highlight spans inside exported code blocks", () => {
    document.title = "Post | Medium";
    document.head.innerHTML = `
      <meta name="author" content="Geronimo" />
      <meta property="article:published_time" content="2025-06-15T06:44:34.154Z" />
    `;
    document.body.innerHTML = `
      <article>
        <h1>Post</h1>
        <p>${"A".repeat(160)}</p>
        <pre><span class="base">version <span class="hljs-number" style="color: rgb(28, 0, 207)">0.33</span></span></pre>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://medium.com/@geronimo7/post");
    expect(result.ok).toBe(true);
    expect(result.data?.contentHtml).toContain("hljs-number");
    expect(result.data?.contentHtml).toContain("style=\"color: rgb(28, 0, 207)\"");
    expect(result.data?.contentHtml).toContain(">0.33<");
  });

  it("preserves structured math in medium title and subtitle", () => {
    document.title = "Post | Medium";
    document.head.innerHTML = `
      <meta name="author" content="Geronimo" />
      <meta property="article:published_time" content="2025-06-15T06:44:34.154Z" />
    `;
    document.body.innerHTML = `
      <article>
        <h1>
          Optimizing
          <span class="katex">
            <span class="katex-mathml">
              <math><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math>
            </span>
            <span class="katex-html" aria-hidden="true">x2x^2</span>
          </span>
        </h1>
        <h2>
          With
          <span class="MathJax" data-mathml="&lt;math display=&quot;block&quot;&gt;&lt;mrow&gt;&lt;mi&gt;y&lt;/mi&gt;&lt;mo&gt;=&lt;/mo&gt;&lt;mn&gt;1&lt;/mn&gt;&lt;/mrow&gt;&lt;/math&gt;">
            <span aria-hidden="true">y=1y=1</span>
          </span>
        </h2>
        <p>${"A".repeat(160)}</p>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://medium.com/@geronimo7/post");
    expect(result.ok).toBe(true);
    const contentHtml = result.data?.contentHtml ?? "";
    expect(contentHtml).toContain("mdv1-title");
    expect(contentHtml).toContain("mdv1-subtitle");
    expect(contentHtml).toContain("ce-math-inline");
    expect(contentHtml).toContain("ce-math-display");
    expect(contentHtml).toContain("<math");
    expect(stripMathSourceAttrs(contentHtml)).not.toContain("x^2");
    expect(contentHtml).not.toContain("katex-html");
    expect(contentHtml).not.toContain("aria-hidden");
  });

  it("serializes medium katex inline math once without visual or annotation duplicates", () => {
    document.title = "Math Post | Medium";
    document.head.innerHTML = `<meta name="author" content="Ada" />`;
    document.body.innerHTML = `
      <article>
        <h1>Math Post</h1>
        <p>
          Target term
          <span class="katex">
            <span class="katex-mathml">
              <math><semantics><mrow><msub><mi>T</mi><mi>RKL</mi></msub></mrow><annotation encoding="application/x-tex">T_{RKL}</annotation></semantics></math>
            </span>
            <span class="katex-html" aria-hidden="true">TRKLT_{RKL}TRKL</span>
          </span>
          is used in the decomposition.
        </p>
        <p>${"This Medium paragraph adds enough real prose for extraction and keeps the formula embedded in ordinary article text. ".repeat(3)}</p>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://medium.com/@ada/math-post");

    expect(result.ok).toBe(true);
    expect(result.data?.extractorId).toBe("medium-v1");
    const content = result.data?.contentHtml ?? "";
    const rendered = new DOMParser().parseFromString(content, "text/html");
    expect(rendered.querySelectorAll(".ce-math-inline").length).toBe(1);
    expect(rendered.querySelectorAll(".ce-math-inline math").length).toBe(1);
    expect(content).not.toContain("katex-html");
    expect(stripMathSourceAttrs(content)).not.toContain("T_{RKL}");
    expect(result.data?.textContent.match(/T_\{RKL\}/g)?.length ?? 0).toBe(1);
    expect(result.data?.textContent).not.toContain("TRKLT_{RKL}TRKL");
  });

  it("serializes medium mathjax display math without enabling bare-tex prose rendering", () => {
    document.title = "Display Math | Medium";
    document.head.innerHTML = `<meta name="author" content="Ada" />`;
    document.body.innerHTML = `
      <article>
        <h1>Display Math</h1>
        <p>We keep model_v2 and casual \\theta prose as text before the structured equation.</p>
        <p>
          <mjx-container display="true" class="MathJax">
            <mjx-assistive-mml>
              <math display="block"><semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math>
            </mjx-assistive-mml>
            <mjx-math aria-hidden="true">E=mc2E=mc^2</mjx-math>
          </mjx-container>
        </p>
        <p>${"This Medium paragraph adds enough real prose for extraction and confirms surrounding text remains normal article content. ".repeat(3)}</p>
      </article>
    `;

    const result = extractMainFromDocument(document, "https://medium.com/@ada/display-math");

    expect(result.ok).toBe(true);
    const content = result.data?.contentHtml ?? "";
    const rendered = new DOMParser().parseFromString(content, "text/html");
    expect(rendered.querySelectorAll(".ce-math-display").length).toBe(1);
    expect(rendered.querySelectorAll(".ce-math-display math").length).toBe(1);
    expect(content).toContain("model_v2");
    expect(content).toContain("\\theta");
    expect(content).not.toContain("mjx-math");
    expect(stripMathSourceAttrs(content)).not.toContain("E=mc^2");
    expect(result.data?.textContent.match(/E=mc\^2/g)?.length ?? 0).toBe(1);
  });
});
