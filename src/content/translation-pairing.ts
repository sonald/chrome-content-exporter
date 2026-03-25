import { normalizeVisibleText } from "./extract-helpers";

export interface TranslationPairCandidate {
  kind: "heading" | "paragraph" | "quote";
  text: string;
  html?: string;
  translationText?: string;
  translationHtml?: string;
  level?: number;
}

function countPattern(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function calcCharRatio(text: string, pattern: RegExp): number {
  const normalized = text.replace(/\s+/g, "");
  if (!normalized) {
    return 0;
  }

  return countPattern(normalized, pattern) / normalized.length;
}

function isLikelySourceText(text: string): boolean {
  const normalized = normalizeVisibleText(text);
  const latinRatio = calcCharRatio(normalized, /[A-Za-z]/g);
  const cjkRatio = calcCharRatio(normalized, /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g);
  return normalized.length >= 12 && latinRatio >= 0.25 && cjkRatio <= 0.45;
}

function isLikelyTranslationText(text: string): boolean {
  const normalized = normalizeVisibleText(text);
  const latinRatio = calcCharRatio(normalized, /[A-Za-z]/g);
  const cjkRatio = calcCharRatio(normalized, /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g);
  return normalized.length >= 6 && cjkRatio >= 0.12 && latinRatio <= 0.55;
}

function hasCompatibleTranslationShape(current: TranslationPairCandidate, next: TranslationPairCandidate): boolean {
  if (current.kind === next.kind) {
    return current.kind !== "heading" || next.kind !== "heading" || current.level === next.level;
  }

  return (current.kind === "heading" || current.kind === "quote") && next.kind === "paragraph";
}

export function mergeTranslationPair<T extends TranslationPairCandidate>(current: T, next: T): T {
  return {
    ...current,
    translationText: next.text,
    translationHtml: next.html
  };
}

export function pairAdjacentTranslations<T>(blocks: T[], options: {
  isTranslatable: (block: T) => block is T & TranslationPairCandidate;
  mergePair?: (current: T & TranslationPairCandidate, next: T & TranslationPairCandidate) => T;
}): T[] {
  const paired: T[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const current = blocks[index];
    const next = blocks[index + 1];

    if (!current) {
      continue;
    }

    if (!next || !options.isTranslatable(current) || !options.isTranslatable(next)) {
      paired.push(current);
      continue;
    }

    if (current.translationText || !hasCompatibleTranslationShape(current, next)) {
      paired.push(current);
      continue;
    }

    if (!isLikelySourceText(current.text) || !isLikelyTranslationText(next.text)) {
      paired.push(current);
      continue;
    }

    const sourceLength = Math.max(normalizeVisibleText(current.text).replace(/\s+/g, "").length, 1);
    const translationLength = normalizeVisibleText(next.text).replace(/\s+/g, "").length;
    const ratio = translationLength / sourceLength;
    if (ratio < 0.15 || ratio > 3.2) {
      paired.push(current);
      continue;
    }

    paired.push(options.mergePair ? options.mergePair(current, next) : mergeTranslationPair(current, next));
    index += 1;
  }

  return paired;
}
