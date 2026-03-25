export const MIN_TEXT_LENGTH = 400;

export function normalizeVisibleText(input: string): string {
  return input
    .replace(/[\u200B-\u200D\u2060\uFEFF\u2066-\u2069]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function absolutize(url: string, baseUrl: string): string {
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    return url;
  }
}

export function toUnique<T>(items: T[], keyGetter: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];

  for (const item of items) {
    const key = keyGetter(item);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    out.push(item);
  }

  return out;
}

export function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function summarize(text: string, maxLength: number): string {
  const normalized = normalizeVisibleText(text).replace(/\s+/g, " ");
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

export function extractTextWithBreaks(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const tag = element.tagName.toLowerCase();

  if (tag === "br") {
    return "\n";
  }

  const parts = Array.from(element.childNodes).map((child) => extractTextWithBreaks(child));
  const joined = parts.join("");
  if (tag === "p" || tag === "div" || tag === "li") {
    return `${joined}\n`;
  }

  return joined;
}

export function pickBaseUrlForNormalization(doc: Document, fallbackUrl: string): string {
  const baseCandidates = [doc.querySelector("base")?.getAttribute("href"), doc.baseURI, fallbackUrl].filter(
    (value): value is string => Boolean(value)
  );

  for (const candidate of baseCandidates) {
    try {
      return new URL(candidate, fallbackUrl).toString();
    } catch {
      continue;
    }
  }

  return fallbackUrl;
}

export function getMetaContent(doc: Document, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const node = doc.querySelector(selector);
    const content = node?.getAttribute("content")?.trim();
    if (content) {
      return content;
    }
  }

  return undefined;
}
