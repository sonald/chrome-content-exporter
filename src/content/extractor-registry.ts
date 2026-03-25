import type { SiteExtractor } from "./extractor-contracts";

export class SiteExtractorRegistry {
  private readonly extractors: SiteExtractor[];

  constructor(extractors: SiteExtractor[]) {
    this.extractors = [...extractors].sort((left, right) => right.priority - left.priority);
  }

  list(): SiteExtractor[] {
    return [...this.extractors];
  }

  getById(id: string): SiteExtractor | null {
    return this.extractors.find((extractor) => extractor.id === id) ?? null;
  }

  resolve(context: Parameters<SiteExtractor["match"]>[0]): SiteExtractor | null {
    return this.extractors.find((extractor) => extractor.match(context)) ?? null;
  }
}
