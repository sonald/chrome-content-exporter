import { createRemovalRuleScope } from "../shared/custom-removal-rules";
import type { CustomRemovalRuleDraft } from "../shared/types";

const SELECTABLE_TAGS = new Set([
  "article",
  "section",
  "aside",
  "nav",
  "div",
  "figure",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "table"
]);
const FORBIDDEN_TAGS = new Set(["html", "body", "main"]);
const DYNAMIC_TOKEN_PATTERN = /(^|[-_])(css|jsx|sc|emotion|styled|chakra|mantine|ant|mui)-|[A-Za-z0-9]{10,}\d{3,}/i;
const LONG_DIGIT_PATTERN = /\d{3,}/;
const REPAIR_SELECTED_ATTR = "data-content-exporter-repair-id";

function escapeCssIdentifier(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }

  return value.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

function escapeCssAttributeValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isStableToken(token: string): boolean {
  const normalized = token.trim();
  if (!normalized || normalized.length > 48) {
    return false;
  }

  if (DYNAMIC_TOKEN_PATTERN.test(normalized)) {
    return false;
  }

  const segments = normalized.split(/[-_]/).filter(Boolean);
  if (segments.length >= 5 && segments.every((segment) => segment.length <= 3)) {
    return false;
  }

  return true;
}

function stableClassTokens(element: Element): string[] {
  return Array.from(element.classList).filter((token) => isStableToken(token) && !LONG_DIGIT_PATTERN.test(token));
}

function candidateSelectors(element: Element): string[] {
  const tag = element.tagName.toLowerCase();
  const selectors: string[] = [];
  const id = element.getAttribute("id");
  if (id && isStableToken(id) && !LONG_DIGIT_PATTERN.test(id)) {
    selectors.push(`#${escapeCssIdentifier(id)}`);
  }

  const namedAttributes = ["data-testid", "data-test", "data-qa", "data-component", "data-section"];
  for (const attribute of namedAttributes) {
    const value = element.getAttribute(attribute);
    if (value && isStableToken(value)) {
      selectors.push(`${tag}[${attribute}="${escapeCssAttributeValue(value)}"]`);
    }
  }

  const role = element.getAttribute("role");
  if (role && isStableToken(role)) {
    selectors.push(`${tag}[role="${escapeCssAttributeValue(role)}"]`);
  }

  const ariaLabel = element.getAttribute("aria-label")?.trim();
  if (ariaLabel && ariaLabel.length <= 64) {
    selectors.push(`${tag}[aria-label="${escapeCssAttributeValue(ariaLabel)}"]`);
  }

  const stableClasses = stableClassTokens(element);
  if (stableClasses.length > 0) {
    const maxClassCount = Math.min(stableClasses.length, 5);
    for (let classCount = Math.min(2, maxClassCount); classCount <= maxClassCount; classCount += 1) {
      selectors.push(`${tag}.${stableClasses.slice(0, classCount).map((token) => escapeCssIdentifier(token)).join(".")}`);
    }
  }

  const parent = element.parentElement;
  if (parent) {
    const parentId = parent.getAttribute("id");
    if (parentId && isStableToken(parentId) && !LONG_DIGIT_PATTERN.test(parentId)) {
      selectors.push(`#${escapeCssIdentifier(parentId)} > ${tag}`);
    }
  }

  return selectors;
}

function isUniqueEnough(selector: string, doc: Document): boolean {
  try {
    const matches = doc.querySelectorAll(selector).length;
    return matches >= 1 && matches <= 3;
  } catch {
    return false;
  }
}

export function makeRepairTemporarySelector(selectionId: string): string {
  return `[${REPAIR_SELECTED_ATTR}="${escapeCssAttributeValue(selectionId)}"]`;
}

export function markRepairSelected(element: HTMLElement, selectionId: string): void {
  element.setAttribute(REPAIR_SELECTED_ATTR, selectionId);
}

export function unmarkRepairSelected(element: HTMLElement): void {
  element.removeAttribute(REPAIR_SELECTED_ATTR);
}

export function isSelectableRepairElement(element: Element, viewport: { width: number; height: number }): boolean {
  const tag = element.tagName.toLowerCase();
  if (FORBIDDEN_TAGS.has(tag) || !SELECTABLE_TAGS.has(tag)) {
    return false;
  }

  const htmlElement = element as HTMLElement;
  const rect = htmlElement.getBoundingClientRect();
  if (rect.width < 24 || rect.height < 24) {
    return false;
  }

  if (rect.width / Math.max(viewport.width, 1) > 0.96 && rect.height / Math.max(viewport.height, 1) > 0.85) {
    return false;
  }

  return true;
}

export function findRepairCandidate(startNode: Element | null, viewport: { width: number; height: number }): HTMLElement | null {
  let current = startNode instanceof HTMLElement ? startNode : null;
  while (current) {
    if (isSelectableRepairElement(current, viewport)) {
      return current;
    }
    current = current.parentElement;
  }

  return null;
}

export function summarizeRepairElement(element: Element): { label?: string; detectedText?: string } {
  const label = element.getAttribute("aria-label")?.trim() || element.getAttribute("id")?.trim() || undefined;
  const detectedText = element.textContent?.replace(/\s+/g, " ").trim().slice(0, 80) || undefined;
  return {
    label,
    detectedText
  };
}

export function buildStableRemovalRuleDraft(element: Element, url: string): CustomRemovalRuleDraft | null {
  const selectors = candidateSelectors(element);
  const selector = selectors.find((candidate) => isUniqueEnough(candidate, element.ownerDocument));
  if (!selector) {
    return null;
  }

  const summary = summarizeRepairElement(element);
  return {
    scope: createRemovalRuleScope(url),
    selector,
    sourceUrlSample: url,
    label: summary.label,
    detectedText: summary.detectedText
  };
}
