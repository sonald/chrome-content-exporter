import ParseError from "katex/src/ParseError";
import Settings, { type SettingsOptions } from "katex/src/Settings";
import buildTree from "katex/src/buildTree";
import parseTree from "katex/src/parseTree";
import { escapeHtml } from "./extract-helpers";

export function renderMathToMarkup(expression: string, options: SettingsOptions): string {
  const settings = new Settings(options);

  try {
    const tree = parseTree(expression, settings);
    return buildTree(tree, expression, settings).toMarkup();
  } catch (error) {
    if (settings.throwOnError || !(error instanceof ParseError)) {
      throw error;
    }

    return `<span class="katex-error" title="${escapeHtml(String(error))}">${escapeHtml(expression)}</span>`;
  }
}
