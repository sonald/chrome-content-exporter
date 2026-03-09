interface AdapterConfig {
  hostMatch: (hostname: string) => boolean;
  selectors: string[];
  siteName: string;
}

interface SelectorResult {
  element: Element;
  score: number;
}

export interface AdapterResult {
  contentElement: Element;
  title?: string;
  byline?: string;
  siteName?: string;
  warnings: string[];
}

const ADAPTERS: AdapterConfig[] = [
  {
    hostMatch: (hostname) => hostname === "arxiv.org" || hostname.endsWith(".arxiv.org"),
    selectors: [".ltx_page_content", ".ltx_document", "article", "#content", "main"],
    siteName: "arXiv"
  },
  {
    hostMatch: (hostname) => hostname.includes("substack.com"),
    selectors: [".available-content", "article", "main", "[data-testid='post-content']"],
    siteName: "Substack"
  },
  {
    hostMatch: (hostname) => hostname === "medium.com" || hostname.endsWith(".medium.com"),
    selectors: ["article", "main article", "[data-testid='storyContent']", "[role='main'] article"],
    siteName: "Medium"
  },
  {
    hostMatch: (hostname) => hostname === "openai.com" || hostname.endsWith(".openai.com"),
    selectors: ["main article", "article", "main", "[role='main']"],
    siteName: "OpenAI"
  }
];

const GENERIC_SELECTORS = ["article", "main", "[role='main']", ".post-content", ".entry-content"];
const BYLINE_SELECTORS = ["[rel='author']", ".byline", "[itemprop='author']", "a[rel='author']"];

function scoreElement(element: Element): number {
  const textLength = (element.textContent ?? "").trim().length;
  const paragraphCount = element.querySelectorAll("p").length;
  return textLength + paragraphCount * 80;
}

function findBestBySelectors(root: ParentNode, selectors: string[]): SelectorResult | null {
  const candidates: SelectorResult[] = [];

  for (const selector of selectors) {
    const matched = root.querySelector(selector);
    if (!matched) {
      continue;
    }

    const score = scoreElement(matched);
    if (score > 0) {
      candidates.push({ element: matched, score });
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ?? null;
}

function findTitle(doc: Document, contentElement: Element): string | undefined {
  const heading = contentElement.querySelector("h1")?.textContent?.trim();
  if (heading) {
    return heading;
  }

  const docHeading = doc.querySelector("h1")?.textContent?.trim();
  if (docHeading) {
    return docHeading;
  }

  const title = doc.title?.trim();
  if (!title) {
    return undefined;
  }

  return title.replace(/\s*[\-|•]\s*[^\-|•]+$/, "").trim();
}

function findByline(doc: Document): string | undefined {
  for (const selector of BYLINE_SELECTORS) {
    const text = doc.querySelector(selector)?.textContent?.trim();
    if (text) {
      return text;
    }
  }

  return undefined;
}

export function extractWithSiteAdapters(doc: Document, url: string): AdapterResult | null {
  const warnings: string[] = [];
  const parsedUrl = new URL(url);
  const adapter = ADAPTERS.find((item) => item.hostMatch(parsedUrl.hostname));

  if (adapter) {
    const matched = findBestBySelectors(doc, adapter.selectors);
    if (matched) {
      return {
        contentElement: matched.element,
        title: findTitle(doc, matched.element),
        byline: findByline(doc),
        siteName: adapter.siteName,
        warnings
      };
    }

    warnings.push(`站点适配器未命中，回退到通用提取：${adapter.siteName}`);
  }

  const genericMatched = findBestBySelectors(doc, GENERIC_SELECTORS);
  if (!genericMatched) {
    return null;
  }

  return {
    contentElement: genericMatched.element,
    title: findTitle(doc, genericMatched.element),
    byline: findByline(doc),
    siteName: parsedUrl.hostname,
    warnings
  };
}
