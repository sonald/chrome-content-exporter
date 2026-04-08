import { extractMainFromDocumentWithRetry } from "./extract-pipeline";

const EXTRACT_PIPELINE_RUNTIME_KEY = "__contentExporterExtractPipelineRuntime";

type RuntimeWindow = Window & {
  [EXTRACT_PIPELINE_RUNTIME_KEY]?: typeof extractMainFromDocumentWithRetry;
};

export function onExecute(): void {
  (window as RuntimeWindow)[EXTRACT_PIPELINE_RUNTIME_KEY] = extractMainFromDocumentWithRetry;
}
