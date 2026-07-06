import JSZip from "jszip";
import type { ExportResult, ExtractedArticle } from "../shared/types";
import { downloadBlob, sanitizeFileName } from "./download";

interface EmbeddedImage {
  id: string;
  href: string;
  mediaType: string;
}

interface BuildEpubOutput {
  blob: Blob;
  warnings: string[];
}

interface BuildEpubBinaryOutput {
  data: Uint8Array;
  warnings: string[];
}

const XHTML_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);

const EPUB_STYLESHEET = `
body {
  margin: 0;
  color: #111827;
  font-family: Georgia, "Songti SC", serif;
  line-height: 1.68;
}

.article {
  overflow-wrap: break-word;
}

.article h1,
.article h2,
.article h3,
.article h4 {
  margin: 1.3em 0 0.55em;
  line-height: 1.25;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-weight: 800;
}

.article h1,
.article .hero-headline {
  font-size: 1.8em;
}

.article h2 {
  font-size: 1.45em;
}

.article h3 {
  font-size: 1.22em;
}

.article p,
.article ul,
.article ol,
.article blockquote,
.article figure,
.article pre {
  margin: 0.9em 0;
}

.article img,
.article svg {
  max-width: 100%;
  height: auto;
}

.article a {
  color: #1d4ed8;
}

.article blockquote {
  padding-left: 1em;
  border-left: 0.18em solid #0ea5e9;
  color: #374151;
}

.article pre,
.article code {
  font-family: Menlo, Consolas, monospace;
}

.article pre {
  padding: 0.85em;
  border-radius: 0.35em;
  background: #0f172a;
  color: #e2e8f0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.article :not(pre) > code {
  padding: 0.08em 0.28em;
  border-radius: 0.22em;
  background: #eef2ff;
  color: #312e81;
  font-size: 0.92em;
}

.article .highlight,
.article .highlighter-rouge {
  margin: 1em 0;
}

.article .highlight pre,
.article .highlighter-rouge .highlight {
  margin: 0;
}

.article pre .c,
.article pre .c1,
.article pre .cm,
.article pre .cp,
.article pre .cs,
.article pre .hljs-comment,
.article pre .hljs-quote {
  color: #94a3b8;
  font-style: italic;
}

.article pre .k,
.article pre .kc,
.article pre .kd,
.article pre .kn,
.article pre .kp,
.article pre .kr,
.article pre .kt,
.article pre .ow,
.article pre .hljs-keyword,
.article pre .hljs-selector-tag,
.article pre .hljs-subst {
  color: #d946ef;
  font-weight: 700;
}

.article pre .s,
.article pre .s1,
.article pre .s2,
.article pre .sa,
.article pre .sb,
.article pre .sc,
.article pre .sd,
.article pre .se,
.article pre .sh,
.article pre .si,
.article pre .sr,
.article pre .ss,
.article pre .hljs-string,
.article pre .hljs-regexp,
.article pre .hljs-symbol,
.article pre .hljs-bullet {
  color: #34d399;
}

.article pre .m,
.article pre .mb,
.article pre .mf,
.article pre .mh,
.article pre .mi,
.article pre .mo,
.article pre .il,
.article pre .hljs-number,
.article pre .hljs-literal {
  color: #fb923c;
}

.article pre .na,
.article pre .nb,
.article pre .nc,
.article pre .nd,
.article pre .ne,
.article pre .nf,
.article pre .fm,
.article pre .nn,
.article pre .nt,
.article pre .nv,
.article pre .vc,
.article pre .vg,
.article pre .vi,
.article pre .vm,
.article pre .hljs-title,
.article pre .hljs-built_in,
.article pre .hljs-type,
.article pre .hljs-params,
.article pre .hljs-attr,
.article pre .hljs-attribute,
.article pre .hljs-name,
.article pre .hljs-meta {
  color: #60a5fa;
}

.article .immersive-translate-target-wrapper {
  display: block;
  margin-top: 0.42em;
}

.article .immersive-translate-target-wrapper > br:first-child {
  display: none;
}

.article .immersive-translate-target-translation-block-wrapper {
  display: block;
  margin-top: 0.35em;
  padding: 0.55em 0.75em;
  border-left: 0.18em solid #0ea5e9;
  background: #eff6ff;
  color: #0f5f78;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 0.94em;
  line-height: 1.72;
}

.article .immersive-translate-target-translation-inline-wrapper {
  padding: 0.08em 0.24em;
  border-radius: 0.2em;
  background: #eff6ff;
  color: #0f5f78;
}

.article .article-header {
  margin-bottom: 1.5em;
}

.article .category-eyebrow,
.article .tagssheet {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 0.86em;
}

.article .category-eyebrow__date {
  margin-left: 0.3em;
  color: #4b5563;
}

.article .tag {
  margin-right: 0.35em;
}
`.trim();

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function guessImageExtension(mediaType: string): string {
  if (mediaType.includes("png")) {
    return "png";
  }
  if (mediaType.includes("webp")) {
    return "webp";
  }
  if (mediaType.includes("gif")) {
    return "gif";
  }
  if (mediaType.includes("svg")) {
    return "svg";
  }
  return "jpg";
}

function buildContainerXml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
}

function buildNavXhtml(title: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN" lang="zh-CN">
  <head><title>${escapeXml(title)}</title></head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>目录</h1>
      <ol>
        <li><a href="chapter.xhtml">${escapeXml(title)}</a></li>
      </ol>
    </nav>
  </body>
</html>`;
}

function buildChapterXhtml(title: string, articleHtml: string, includeTitle = true): string {
  const normalizedBody = normalizeHtmlFragmentToXhtml(articleHtml);
  const titleMarkup = includeTitle ? `\n      <h1>${escapeXml(title)}</h1>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN" lang="zh-CN">
  <head>
    <title>${escapeXml(title)}</title>
    <meta charset="utf-8" />
    <link rel="stylesheet" type="text/css" href="style.css" />
  </head>
  <body>
    <article class="article">${titleMarkup}
      ${normalizedBody}
    </article>
  </body>
</html>`;
}

function serializeNodeAsXhtml(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeXml(node.textContent ?? "");
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const tagName = element.tagName.toLowerCase();
  const extraMathXmlns =
    tagName === "math" && !element.hasAttribute("xmlns")
      ? ' xmlns="http://www.w3.org/1998/Math/MathML"'
      : "";
  const attrs = `${extraMathXmlns}${Array.from(element.attributes)
    .map((attr) => ` ${attr.name}="${escapeXml(attr.value)}"`)
    .join("")}`;

  if (XHTML_VOID_TAGS.has(tagName)) {
    return `<${tagName}${attrs} />`;
  }

  const children = Array.from(element.childNodes).map(serializeNodeAsXhtml).join("");
  return `<${tagName}${attrs}>${children}</${tagName}>`;
}

function normalizeHtmlFragmentToXhtml(fragmentHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<section>${fragmentHtml}</section>`, "text/html");
  const section = doc.querySelector("section");
  if (!section) {
    return "";
  }

  return Array.from(section.childNodes).map(serializeNodeAsXhtml).join("");
}

function buildContentOpf(
  title: string,
  sourceUrl: string,
  embeddedImages: EmbeddedImage[],
  language = "zh-CN"
): string {
  const imageManifest = embeddedImages
    .map((image) => `    <item id="${image.id}" href="${image.href}" media-type="${image.mediaType}"/>`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<package version="3.0" xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${escapeXml(sourceUrl)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${escapeXml(language)}</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
    <item id="style" href="style.css" media-type="text/css"/>
${imageManifest ? `${imageManifest}\n` : ""}  </manifest>
  <spine>
    <itemref idref="chapter"/>
  </spine>
</package>`;
}

async function embedImages(
  article: ExtractedArticle,
  root: HTMLElement,
  zip: JSZip,
  fetcher: typeof fetch,
  warnings: string[]
): Promise<EmbeddedImage[]> {
  const embedded: EmbeddedImage[] = [];
  const images = Array.from(root.querySelectorAll("img[src]"));

  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    const src = image.getAttribute("src");
    if (!src) {
      continue;
    }

    const absoluteSrc = new URL(src, article.sourceUrl).toString();

    try {
      const response = await fetcher(absoluteSrc);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const mediaType = (response.headers.get("content-type") || "image/jpeg").split(";")[0];
      if (!mediaType.startsWith("image/")) {
        throw new Error(`unsupported media type: ${mediaType}`);
      }

      const data = await response.arrayBuffer();
      const ext = guessImageExtension(mediaType);
      const fileName = `img-${String(index + 1).padStart(4, "0")}.${ext}`;
      const href = `images/${fileName}`;

      zip.file(`OEBPS/${href}`, data);
      image.setAttribute("src", href);

      embedded.push({
        id: `img-${index + 1}`,
        href,
        mediaType
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`图片下载失败（${absoluteSrc}）：${message}`);
      image.setAttribute("data-original-src", absoluteSrc);
    }
  }

  return embedded;
}

export async function buildOfflineEpubBinary(
  article: ExtractedArticle,
  fetcher: typeof fetch = fetch
): Promise<BuildEpubBinaryOutput> {
  const warnings = [...article.warnings];
  const parser = new DOMParser();
  const wrapper = parser.parseFromString(`<section>${article.contentHtml}</section>`, "text/html");
  const root = wrapper.querySelector("section");

  if (!root) {
    throw new Error("正文 HTML 解析失败");
  }

  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", buildContainerXml());

  const embeddedImages = await embedImages(article, root, zip, fetcher, warnings);
  const chapter = buildChapterXhtml(article.title, root.innerHTML, !root.querySelector("h1"));
  const nav = buildNavXhtml(article.title);
  const opf = buildContentOpf(article.title, article.sourceUrl, embeddedImages, article.lang);

  zip.file("OEBPS/chapter.xhtml", chapter);
  zip.file("OEBPS/nav.xhtml", nav);
  zip.file("OEBPS/content.opf", opf);
  zip.file("OEBPS/style.css", EPUB_STYLESHEET);

  const data = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE"
  });

  return {
    data,
    warnings
  };
}

export async function buildOfflineEpub(
  article: ExtractedArticle,
  fetcher: typeof fetch = fetch
): Promise<BuildEpubOutput> {
  const { data, warnings } = await buildOfflineEpubBinary(article, fetcher);
  return {
    blob: new Blob([data], { type: "application/epub+zip" }),
    warnings
  };
}

export async function exportOfflineEpub(article: ExtractedArticle): Promise<ExportResult> {
  const { blob, warnings } = await buildOfflineEpub(article);
  const fileName = `${sanitizeFileName(article.title)}.epub`;
  await downloadBlob(blob, fileName);

  return {
    ok: true,
    fileName,
    warning: warnings.length > 0 ? warnings.slice(0, 2).join("；") : undefined
  };
}
