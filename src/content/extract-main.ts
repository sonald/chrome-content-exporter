import type { RawExtractedArticle, RuntimeResponse } from "../shared/types";
import { extractMainFromDocument as runExtractMainFromDocument } from "./extract-pipeline";
import { bindContentExtractBridge } from "./extract-runtime";

export function extractMainFromDocument(doc: Document, url: string): RuntimeResponse<RawExtractedArticle> {
  return runExtractMainFromDocument(doc, url);
}

bindContentExtractBridge();
