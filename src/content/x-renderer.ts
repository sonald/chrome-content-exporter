import type { XCanonicalBlock, XCanonicalDoc, XMediaItem } from "./x-canonical-model";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

function renderInlineText(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br />");
}

function renderMediaItem(item: XMediaItem): string {
  const mediaTag =
    item.type === "video-poster"
      ? `<img src="${escapeAttr(item.src)}" alt="${escapeAttr(item.alt ?? "视频封面")}" loading="lazy" />`
      : `<img src="${escapeAttr(item.src)}" alt="${escapeAttr(item.alt ?? "")}" loading="lazy" />`;

  if (!item.href) {
    return `<figure class="xv2-media-item">${mediaTag}</figure>`;
  }

  return `<figure class="xv2-media-item"><a href="${escapeAttr(
    item.href
  )}" target="_blank" rel="noopener noreferrer nofollow">${mediaTag}</a></figure>`;
}

function renderBlock(block: XCanonicalBlock): string {
  if (block.kind === "heading") {
    const tag = block.level === 1 ? "h2" : block.level === 2 ? "h3" : "h4";
    return `<${tag} class="xv2-heading">${renderInlineText(block.text)}</${tag}>`;
  }

  if (block.kind === "paragraph") {
    return `<p class="xv2-paragraph">${renderInlineText(block.text)}</p>`;
  }

  if (block.kind === "quote") {
    return `<blockquote class="xv2-quote">${renderInlineText(block.text)}</blockquote>`;
  }

  if (block.kind === "code") {
    return `<pre class="xv2-code"><code>${escapeHtml(block.text)}</code></pre>`;
  }

  if (block.kind === "list") {
    const items = block.items.map((item) => `<li>${renderInlineText(item)}</li>`).join("");
    if (block.ordered) {
      return `<ol class="xv2-list xv2-list-ordered">${items}</ol>`;
    }
    return `<ul class="xv2-list xv2-list-unordered">${items}</ul>`;
  }

  if (block.kind === "media") {
    if (block.items.length === 0) {
      return "";
    }

    const colCount = Math.max(1, Math.min(3, block.items.length));
    const items = block.items.map((item) => renderMediaItem(item)).join("");
    return `<div class="xv2-media-grid cols-${colCount}">${items}</div>`;
  }

  const title = block.title ? `<div class="xv2-quote-card-title">${renderInlineText(block.title)}</div>` : "";
  const text = block.text ? `<div class="xv2-quote-card-text">${renderInlineText(block.text)}</div>` : "";
  const authorParts = [block.authorName, block.authorHandle ? `@${block.authorHandle}` : undefined].filter(Boolean);
  const author = authorParts.length > 0 ? `<div class="xv2-quote-card-meta">${renderInlineText(authorParts.join(" · "))}</div>` : "";
  const image = block.imageUrl
    ? `<div class="xv2-quote-card-image"><img src="${escapeAttr(block.imageUrl)}" alt="" loading="lazy" /></div>`
    : "";

  return `<a class="xv2-quote-card" href="${escapeAttr(
    block.href
  )}" target="_blank" rel="noopener noreferrer nofollow">${image}<span class="xv2-quote-card-body">${title}${text}${author}</span></a>`;
}

export function renderXCanonicalDoc(doc: XCanonicalDoc): string {
  const authorName = renderInlineText(doc.author.name);
  const handle = doc.author.handle ? `<span class="xv2-author-handle">@${escapeHtml(doc.author.handle)}</span>` : "";
  const verified = doc.author.verified ? `<span class="xv2-verified" aria-label="认证账号">✔</span>` : "";
  const published = doc.author.publishedTime
    ? `<time class="xv2-published" datetime="${escapeAttr(doc.author.publishedTime)}">${escapeHtml(
        doc.author.publishedTime
      )}</time>`
    : "";
  const avatar = doc.author.avatarUrl
    ? `<img class="xv2-avatar" src="${escapeAttr(doc.author.avatarUrl)}" alt="" loading="lazy" />`
    : `<span class="xv2-avatar xv2-avatar-fallback" aria-hidden="true"></span>`;
  const excerpt = doc.excerpt ? `<p class="xv2-excerpt">${renderInlineText(doc.excerpt)}</p>` : "";

  const blocks = doc.blocks.map((block) => renderBlock(block)).filter((html) => html.length > 0).join("");

  return `
    <article class="xv2-root" data-source-type="${escapeAttr(doc.sourceType)}">
      <header class="xv2-header">
        <div class="xv2-author">
          ${avatar}
          <div class="xv2-author-body">
            <div class="xv2-author-line">
              <span class="xv2-author-name">${authorName}</span>${verified}${handle}
            </div>
            ${published}
          </div>
        </div>
        <h1 class="xv2-title">${renderInlineText(doc.title)}</h1>
        ${excerpt}
      </header>
      <section class="xv2-content">
        ${blocks}
      </section>
    </article>
  `.trim();
}
