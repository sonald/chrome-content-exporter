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

function renderTextOrHtml(text: string, html?: string): string {
  const trimmed = html?.trim();
  if (trimmed) {
    return trimmed;
  }

  return renderInlineText(text);
}

type TranslationVariant = {
  kind: "heading" | "paragraph" | "quote";
  level?: 1 | 2 | 3;
};

function renderTranslation(variant: TranslationVariant, translationText?: string, translationHtml?: string): string {
  if (!translationText && !translationHtml) {
    return "";
  }

  const body = translationHtml?.trim() ? translationHtml : renderInlineText(translationText ?? "");
  const classes = ["xv2-translation", `xv2-translation-${variant.kind}`];
  if (variant.kind === "heading" && variant.level) {
    classes.push(`xv2-translation-heading-level-${variant.level}`);
  }

  return `<div class="${classes.join(" ")}" data-kind="translation">${body}</div>`;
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

function renderMediaGrid(items: XMediaItem[], extraClass = ""): string {
  if (items.length === 0) {
    return "";
  }

  const colCount = Math.max(1, Math.min(3, items.length));
  const className = `xv2-media-grid cols-${colCount}${extraClass ? ` ${extraClass}` : ""}`;
  return `<div class="${className}">${items.map((item) => renderMediaItem(item)).join("")}</div>`;
}

function renderBlock(block: XCanonicalBlock): string {
  if (block.kind === "heading") {
    const tag = block.level === 1 ? "h2" : block.level === 2 ? "h3" : "h4";
    return `<${tag} class="xv2-heading">${renderTextOrHtml(block.text, block.html)}</${tag}>${renderTranslation(
      { kind: "heading", level: block.level },
      block.translationText,
      block.translationHtml
    )}`;
  }

  if (block.kind === "paragraph") {
    return `<p class="xv2-paragraph">${renderTextOrHtml(block.text, block.html)}</p>${renderTranslation(
      { kind: "paragraph" },
      block.translationText,
      block.translationHtml
    )}`;
  }

  if (block.kind === "quote") {
    return `<blockquote class="xv2-quote">${renderTextOrHtml(block.text, block.html)}</blockquote>${renderTranslation(
      { kind: "quote" },
      block.translationText,
      block.translationHtml
    )}`;
  }

  if (block.kind === "code") {
    const language = block.language ? `<div class="xv2-code-header">${escapeHtml(block.language)}</div>` : "";
    const body = block.html?.trim() ? block.html : escapeHtml(block.text);
    return `<div class="xv2-code-block">${language}<pre class="xv2-code"><code>${body}</code></pre></div>`;
  }

  if (block.kind === "list") {
    const items = block.items.map((item) => `<li>${renderInlineText(item)}</li>`).join("");
    if (block.ordered) {
      return `<ol class="xv2-list xv2-list-ordered">${items}</ol>`;
    }
    return `<ul class="xv2-list xv2-list-unordered">${items}</ul>`;
  }

  if (block.kind === "media") {
    return renderMediaGrid(block.items);
  }

  if (block.kind === "embed-post") {
    const authorParts = [block.authorName, block.authorHandle ? `@${block.authorHandle}` : undefined].filter(Boolean);
    const authorLine = authorParts.length > 0 ? `<div class="xv2-embed-author">${renderInlineText(authorParts.join(" · "))}</div>` : "";
    const published = block.publishedTime ? `<time class="xv2-embed-time">${escapeHtml(block.publishedTime)}</time>` : "";
    const text = block.text || block.html
      ? `<div class="xv2-embed-text">${renderTextOrHtml(block.text ?? "", block.html)}</div>`
      : "";
    const media = renderMediaGrid(block.mediaItems ?? [], "xv2-embed-media");

    return `
      <aside class="xv2-embed-post" data-kind="embed-post">
        <div class="xv2-embed-label">内嵌帖子</div>
        <a class="xv2-embed-link" href="${escapeAttr(block.href)}" target="_blank" rel="noopener noreferrer nofollow">
          <div class="xv2-embed-meta">${authorLine}${published}</div>
          ${text}
        </a>
        ${media}
      </aside>
    `.trim();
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
