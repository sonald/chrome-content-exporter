import { escapeAttr, escapeHtml, normalizeVisibleText } from "./extract-helpers";
import { renderMathToMarkup } from "./math-renderer";

const LATEX_DELIMITER_PATTERN = /\\\[((?:\\.|[\s\S])*?)\\\]|\\\(((?:\\.|[\s\S])*?)\\\)/g;
const STRONG_TEX_PATTERN =
  /\\(?:frac|sum|prod|int|nabla|partial|mathbb|mathbf|mathrm|text|left|right|log|theta|pi|hat|tilde|cdot|mid|sim|leq|geq|infty)\b|[_^]\{[^}]+\}|[_^][A-Za-z0-9]|\\[A-Za-z]+/;
const MATH_CONTAINER_SELECTOR = ["math", ".katex", ".MathJax", "mjx-container", ".math.notranslate", "[data-mathml]"].join(
  ","
);
const MATH_SKIP_SELECTOR = "pre, code, script, style, textarea";
const MATH_RENDER_SKIP_SELECTOR = [
  MATH_SKIP_SELECTOR,
  ".ce-math",
  ".katex",
  ".MathJax",
  "mjx-container",
  "math"
].join(",");
const TEX_ANNOTATION_SELECTOR = "annotation[encoding*='tex' i], annotation[encoding='application/x-tex']";
const DUPLICATE_MATH_TEXT_SELECTOR = ".katex-html, [aria-hidden='true'], mjx-assistive-mml, annotation";
const REMOVED_MATH_MARKUP_SELECTOR = "annotation, script, style, svg, canvas, iframe, object, embed";
const ALLOWED_MATH_TAGS = new Set([
  "math",
  "mrow",
  "mi",
  "mn",
  "mo",
  "ms",
  "mtext",
  "mspace",
  "msub",
  "msup",
  "msubsup",
  "mfrac",
  "msqrt",
  "mroot",
  "mfenced",
  "mtable",
  "mtr",
  "mtd",
  "munderover",
  "munder",
  "mover",
  "semantics"
]);
const ALLOWED_MATH_ATTRS = new Set([
  "display",
  "xmlns",
  "mathvariant",
  "stretchy",
  "lspace",
  "rspace",
  "maxsize",
  "minsize"
]);
const PROTOCOL_ATTRS = new Set(["href", "xlink:href", "src"]);

export interface SerializedMath {
  text: string;
  html: string;
  displayMode: boolean;
  tex?: string;
}

export interface SerializeMathNodeOptions {
  allowBareTex?: boolean;
}

/**
 * Returns escaped HTML when math is rendered, and the raw source text when no math is rendered.
 * DOM traversal callers should usually prefer serializeMathNode() so skipped subtrees stay raw.
 */
export function renderLatexTextToMathHtml(sourceText: string, options?: SerializeMathNodeOptions): string {
  const renderedDelimited = renderDelimitedLatex(sourceText);
  if (renderedDelimited !== null) {
    return renderedDelimited;
  }

  if (!options?.allowBareTex || !isStrongBareTex(sourceText)) {
    return sourceText;
  }

  return renderTexExpression(sourceText.trim(), true)?.html ?? sourceText;
}

export function serializeMathElement(element: Element): SerializedMath | null {
  if (element.closest(MATH_SKIP_SELECTOR)) {
    return null;
  }

  if (!isSerializableMathElement(element)) {
    return null;
  }

  const mathElement = findMathElement(element);
  if (!mathElement) {
    return null;
  }

  const tex = findTexSource(element, mathElement);
  const displayMode = isDisplayMath(element, mathElement);
  const text = tex ?? normalizeMathText(mathElement.textContent ?? "");
  const markup = sanitizeMathMarkup(mathElement.outerHTML, element.ownerDocument);

  if (!text && !markup) {
    return null;
  }

  return {
    text,
    html: wrapMathMarkup(markup, displayMode, tex),
    displayMode,
    ...(tex ? { tex } : {})
  };
}

export function serializeMathNode(node: Node, options?: SerializeMathNodeOptions): string | null {
  if (node.nodeType === Node.ELEMENT_NODE) {
    return serializeMathElement(node as Element)?.html ?? null;
  }

  if (node.nodeType !== Node.TEXT_NODE) {
    return null;
  }

  if (isTextNodeInMathRenderSkipSubtree(node as Text)) {
    return null;
  }

  const sourceText = node.textContent ?? "";
  const rendered = renderLatexTextToMathHtml(sourceText, options);
  return rendered === sourceText ? null : rendered;
}

export function renderMathInTextNodes(root: HTMLElement, options?: SerializeMathNodeOptions): void {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];

  while (walker.nextNode()) {
    textNodes.push(walker.currentNode as Text);
  }

  for (const node of textNodes) {
    if (isTextNodeInMathRenderSkipSubtree(node)) {
      continue;
    }

    const rendered = serializeMathNode(node, options);
    if (!rendered) {
      continue;
    }

    const container = doc.createElement("span");
    container.innerHTML = rendered;
    node.replaceWith(...Array.from(container.childNodes));
  }
}

export function textContentWithoutMathDuplicates(node: Node): string {
  return normalizeMathText(collectTextWithoutMathDuplicates(node));
}

function renderDelimitedLatex(sourceText: string): string | null {
  LATEX_DELIMITER_PATTERN.lastIndex = 0;

  let cursor = 0;
  let renderedAny = false;
  let output = "";

  for (const match of sourceText.matchAll(LATEX_DELIMITER_PATTERN)) {
    const start = match.index ?? 0;
    const matchedText = match[0];
    output += escapeHtml(sourceText.slice(cursor, start));

    const expression = (match[1] ?? match[2] ?? "").trim();
    const displayMode = match[1] !== undefined;
    const rendered = expression ? renderTexExpression(expression, displayMode) : null;

    if (rendered) {
      output += rendered.html;
      renderedAny = true;
    } else {
      output += escapeHtml(matchedText);
    }

    cursor = start + matchedText.length;
  }

  if (!renderedAny) {
    return null;
  }

  return output + escapeHtml(sourceText.slice(cursor));
}

function renderTexExpression(expression: string, displayMode: boolean): SerializedMath | null {
  try {
    const markup = sanitizeMathMarkup(
      renderMathToMarkup(expression, {
        displayMode,
        output: "mathml",
        throwOnError: true,
        strict: "ignore"
      })
    );
    const text = normalizeMathText(expression);

    return {
      text,
      html: wrapMathMarkup(markup, displayMode, text),
      displayMode,
      tex: text
    };
  } catch {
    return null;
  }
}

function wrapMathMarkup(markup: string, displayMode: boolean, tex?: string): string {
  const className = displayMode ? "ce-math ce-math-display" : "ce-math ce-math-inline";
  const texAttr = tex ? ` data-tex="${escapeMathSourceAttr(tex)}"` : "";
  return `<span class="${className}"${texAttr}>${markup}</span>`;
}

function escapeMathSourceAttr(value: string): string {
  return escapeAttr(value).replace(/\\/g, "&#92;");
}

function findMathElement(element: Element): Element | null {
  const dataMath = parseDataMathml(element);
  if (dataMath) {
    return dataMath;
  }

  if (isMathElement(element)) {
    return element;
  }

  return (
    element.querySelector(".katex-mathml math") ??
    element.querySelector("mjx-assistive-mml math") ??
    findNestedDataMathmlElement(element) ??
    element.querySelector("math") ??
    null
  );
}

function findNestedDataMathmlElement(element: Element): Element | null {
  const nested = element.querySelector("[data-mathml]");
  return nested ? parseDataMathml(nested) : null;
}

function isSerializableMathElement(element: Element): boolean {
  return element.matches(MATH_CONTAINER_SELECTOR) || isMathOnlyWrapper(element);
}

function isMathOnlyWrapper(element: Element): boolean {
  const meaningfulChildren = Array.from(element.childNodes).filter((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      return (child.textContent ?? "").trim().length > 0;
    }

    return child.nodeType === Node.ELEMENT_NODE;
  });

  if (meaningfulChildren.length !== 1) {
    return false;
  }

  const child = meaningfulChildren[0];
  if (child.nodeType !== Node.ELEMENT_NODE) {
    return false;
  }

  const childElement = child as Element;
  return childElement.matches(MATH_CONTAINER_SELECTOR) || isMathOnlyWrapper(childElement);
}

function parseDataMathml(element: Element): Element | null {
  const source = element.getAttribute("data-mathml");
  if (!source) {
    return null;
  }

  const doc = element.ownerDocument;
  const textarea = doc.createElement("textarea");
  textarea.innerHTML = source;

  const wrapper = doc.createElement("div");
  wrapper.innerHTML = textarea.value;
  return wrapper.querySelector("math");
}

function findTexSource(element: Element, mathElement: Element): string | undefined {
  const explicitTex = firstNonEmptyAttribute(element, ["data-tex", "data-latex", "data-original-tex"]);
  if (explicitTex) {
    return explicitTex;
  }

  const annotation = mathElement.querySelector(TEX_ANNOTATION_SELECTOR);
  const annotationText = annotation?.textContent ? normalizeVisibleText(annotation.textContent) : "";
  return annotationText || undefined;
}

function firstNonEmptyAttribute(element: Element, names: string[]): string | undefined {
  for (const name of names) {
    const value = element.getAttribute(name);
    if (value?.trim()) {
      return normalizeVisibleText(value);
    }
  }

  return undefined;
}

function isDisplayMath(element: Element, mathElement: Element): boolean {
  const display = mathElement.getAttribute("display")?.toLowerCase();
  if (display === "block") {
    return true;
  }

  return Boolean(element.closest(".katex-display, [display='block'], mjx-container[display='true']"));
}

function sanitizeMathMarkup(markup: string, doc?: Document): string {
  const ownerDocument = doc ?? document;
  const wrapper = ownerDocument.createElement("div");
  wrapper.innerHTML = markup;

  wrapper.querySelectorAll(REMOVED_MATH_MARKUP_SELECTOR).forEach((node) => node.remove());
  wrapper.querySelectorAll("*").forEach((node) => {
    if (!ALLOWED_MATH_TAGS.has(node.tagName.toLowerCase())) {
      node.replaceWith(...Array.from(node.childNodes));
      return;
    }

    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name === "style" || name.startsWith("on") || PROTOCOL_ATTRS.has(name)) {
        node.removeAttribute(attribute.name);
        continue;
      }

      if (!ALLOWED_MATH_ATTRS.has(name) && !name.startsWith("data-")) {
        node.removeAttribute(attribute.name);
      }
    }
  });

  return wrapper.innerHTML;
}

function isTextNodeInMathRenderSkipSubtree(node: Text): boolean {
  return Boolean(node.parentElement?.closest(MATH_RENDER_SKIP_SELECTOR));
}

function collectTextWithoutMathDuplicates(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  if (element.matches(DUPLICATE_MATH_TEXT_SELECTOR)) {
    return "";
  }

  if (isMathElement(element)) {
    return findTexSource(element, element) ?? (element.textContent ?? "");
  }

  if (element.matches(MATH_CONTAINER_SELECTOR)) {
    const serialized = serializeMathElement(element);
    if (serialized) {
      return serialized.text;
    }
  }

  return Array.from(element.childNodes)
    .map((child) => collectTextWithoutMathDuplicates(child))
    .join("");
}

function isMathElement(element: Element): boolean {
  return element.tagName.toLowerCase() === "math";
}

function isStrongBareTex(sourceText: string): boolean {
  const text = sourceText.trim();
  if (text.length < 4 || text.includes("\\(") || text.includes("\\[")) {
    return false;
  }

  STRONG_TEX_PATTERN.lastIndex = 0;
  return STRONG_TEX_PATTERN.test(text);
}

function normalizeMathText(value: string): string {
  return normalizeVisibleText(value).replace(/\s+/g, " ");
}
