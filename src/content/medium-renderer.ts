import type { MediumCanonicalBlock, MediumCanonicalDoc } from "./medium-canonical-model";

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
  return trimmed ? trimmed : renderInlineText(text);
}

type TranslationVariant = {
  kind: "title" | "subtitle" | "heading" | "paragraph" | "quote" | "caption";
  level?: 2 | 3 | 4;
};

function renderTranslation(variant: TranslationVariant, translationText?: string, translationHtml?: string): string {
  if (!translationText && !translationHtml) {
    return "";
  }

  const body = translationHtml?.trim() ? translationHtml : renderInlineText(translationText ?? "");
  const classes = ["mdv1-translation", `mdv1-translation-${variant.kind}`];
  if (variant.kind === "heading" && variant.level) {
    classes.push(`mdv1-translation-heading-level-${variant.level}`);
  }

  return `<div class="${classes.join(" ")}" data-kind="translation">${body}</div>`;
}

function renderBlock(block: MediumCanonicalBlock): string {
  if (block.kind === "heading") {
    const tag = block.level === 2 ? "h2" : block.level === 3 ? "h3" : "h4";
    return `<${tag} class="mdv1-heading">${renderTextOrHtml(block.text, block.html)}</${tag}>${renderTranslation(
      { kind: "heading", level: block.level },
      block.translationText,
      block.translationHtml
    )}`;
  }

  if (block.kind === "paragraph") {
    return `<p class="mdv1-paragraph">${renderTextOrHtml(block.text, block.html)}</p>${renderTranslation(
      { kind: "paragraph" },
      block.translationText,
      block.translationHtml
    )}`;
  }

  if (block.kind === "quote") {
    return `<blockquote class="mdv1-quote">${renderTextOrHtml(block.text, block.html)}</blockquote>${renderTranslation(
      { kind: "quote" },
      block.translationText,
      block.translationHtml
    )}`;
  }

  if (block.kind === "list") {
    const items = block.items.map((item) => `<li>${renderInlineText(item)}</li>`).join("");
    return block.ordered
      ? `<ol class="mdv1-list mdv1-list-ordered">${items}</ol>`
      : `<ul class="mdv1-list mdv1-list-unordered">${items}</ul>`;
  }

  if (block.kind === "code") {
    const language = block.language ? `<div class="mdv1-code-header">${escapeHtml(block.language)}</div>` : "";
    const body = block.html?.trim() ? block.html : escapeHtml(block.text);
    return `<div class="mdv1-code-block">${language}<pre class="mdv1-code"><code>${body}</code></pre></div>`;
  }

  if (block.kind === "figure") {
    const image = block.href
      ? `<a href="${escapeAttr(block.href)}" target="_blank" rel="noopener noreferrer nofollow"><img src="${escapeAttr(
          block.src
        )}" alt="${escapeAttr(block.alt ?? "")}" loading="lazy" /></a>`
      : `<img src="${escapeAttr(block.src)}" alt="${escapeAttr(block.alt ?? "")}" loading="lazy" />`;
    const caption = block.captionText || block.captionHtml
      ? `<figcaption class="mdv1-figcaption">${renderTextOrHtml(block.captionText ?? "", block.captionHtml)}</figcaption>${renderTranslation(
          { kind: "caption" },
          block.captionTranslationText,
          block.captionTranslationHtml
        )}`
      : "";
    return `<figure class="mdv1-figure">${image}${caption}</figure>`;
  }

  if (block.kind === "divider") {
    return "<hr class=\"mdv1-divider\" />";
  }

  const title = block.title ? `<div class="mdv1-link-card-title">${renderInlineText(block.title)}</div>` : "";
  const text = block.text ? `<div class="mdv1-link-card-text">${renderInlineText(block.text)}</div>` : "";
  const domain = block.domain ? `<div class="mdv1-link-card-domain">${renderInlineText(block.domain)}</div>` : "";

  return `<a class="mdv1-link-card" href="${escapeAttr(
    block.href
  )}" target="_blank" rel="noopener noreferrer nofollow">${title}${text}${domain}</a>`;
}

export function renderMediumCanonicalDoc(doc: MediumCanonicalDoc): string {
  const author = doc.author.profileUrl
    ? `<a class="mdv1-author-link" href="${escapeAttr(doc.author.profileUrl)}" target="_blank" rel="noopener noreferrer nofollow">${renderInlineText(
        doc.author.name
      )}</a>`
    : `<span class="mdv1-author-link">${renderInlineText(doc.author.name)}</span>`;
  const meta = [author, doc.author.readingTime, doc.author.publishedTime ? `<time datetime="${escapeAttr(doc.author.publishedTime)}">${escapeHtml(doc.author.publishedTime)}</time>` : ""]
    .filter(Boolean)
    .join("<span class=\"mdv1-meta-dot\">·</span>");
  const subtitle = doc.subtitle ? `<p class="mdv1-subtitle">${renderTextOrHtml(doc.subtitle, doc.subtitleHtml)}</p>` : "";
  const subtitleTranslation = renderTranslation(
    { kind: "subtitle" },
    doc.subtitleTranslationText,
    doc.subtitleTranslationHtml
  );
  const titleTranslation = renderTranslation({ kind: "title" }, doc.titleTranslationText, doc.titleTranslationHtml);
  const blocks = doc.blocks.map((block) => renderBlock(block)).join("");

  return `
    <article class="mdv1-root">
      <header class="mdv1-header">
        <div class="mdv1-kicker">Medium</div>
        <h1 class="mdv1-title">${renderTextOrHtml(doc.title, doc.titleHtml)}</h1>
        ${titleTranslation}
        ${subtitle}
        ${subtitleTranslation}
        <div class="mdv1-meta">${meta}</div>
      </header>
      <section class="mdv1-content">${blocks}</section>
    </article>
  `.trim();
}
