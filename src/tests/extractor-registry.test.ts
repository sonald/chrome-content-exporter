import { describe, expect, it } from "vitest";
import type { SiteExtractor } from "../content/extractor-contracts";
import { SiteExtractorRegistry } from "../content/extractor-registry";

function makeExtractor(id: string, priority: number, match: (url: string) => boolean): SiteExtractor {
  return {
    id,
    priority,
    match: (context) => match(context.url),
    extract: () => ({ ok: false, error: `${id} not implemented` }),
    render: () => "",
    cleanPolicy: () => ({
      preCleanSteps: [],
      normalizationSteps: ["links-and-images"],
      sanitizerProfile: "default"
    })
  };
}

describe("site extractor registry", () => {
  it("resolves higher-priority extractors first", () => {
    const registry = new SiteExtractorRegistry([
      makeExtractor("generic", 100, () => true),
      makeExtractor("medium", 200, (url) => url.includes("medium.com"))
    ]);

    const resolved = registry.resolve({ doc: document, url: "https://medium.com/@demo/post" });
    expect(resolved?.id).toBe("medium");
  });

  it("can look up fallback extractors by id", () => {
    const registry = new SiteExtractorRegistry([
      makeExtractor("generic", 100, () => true),
      makeExtractor("medium", 200, (url) => url.includes("medium.com"))
    ]);

    expect(registry.getById("generic")?.id).toBe("generic");
    expect(registry.getById("missing")).toBeNull();
  });
});
