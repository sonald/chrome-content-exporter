import type {
  CustomRemovalRule,
  CustomRemovalRuleDraft,
  CustomRemovalRuleMatchContext,
  CustomRemovalRuleScope
} from "./types";

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase();
}

function normalizePathnamePrefix(pathnamePrefix: string): string {
  const normalized = pathnamePrefix.trim() || "/";
  if (normalized === "/") {
    return "/";
  }

  const withLeadingSlash = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return withLeadingSlash.endsWith("/") ? withLeadingSlash.slice(0, -1) || "/" : withLeadingSlash;
}

export function createRemovalRuleScope(url: string): CustomRemovalRuleScope {
  const parsedUrl = new URL(url);
  const segments = parsedUrl.pathname.split("/").filter(Boolean);
  const pathnamePrefix = segments.length <= 1 ? "/" : `/${segments.slice(0, -1).join("/")}`;

  return {
    hostname: normalizeHostname(parsedUrl.hostname),
    pathnamePrefix: normalizePathnamePrefix(pathnamePrefix)
  };
}

export function normalizeRemovalRuleScope(scope: CustomRemovalRuleScope): CustomRemovalRuleScope {
  return {
    hostname: normalizeHostname(scope.hostname),
    pathnamePrefix: normalizePathnamePrefix(scope.pathnamePrefix)
  };
}

export function normalizeRemovalRuleDraft(rule: CustomRemovalRuleDraft): CustomRemovalRuleDraft {
  return {
    ...rule,
    scope: normalizeRemovalRuleScope(rule.scope),
    selector: rule.selector.trim(),
    sourceUrlSample: rule.sourceUrlSample.trim(),
    label: rule.label?.trim() || undefined,
    detectedText: rule.detectedText?.trim() || undefined
  };
}

export function normalizeRemovalRule(rule: CustomRemovalRule): CustomRemovalRule {
  return {
    ...normalizeRemovalRuleDraft(rule),
    id: rule.id,
    createdAt: rule.createdAt
  };
}

export function buildRemovalRuleMatchContext(url: string): CustomRemovalRuleMatchContext {
  const parsedUrl = new URL(url);
  return {
    url: parsedUrl.toString(),
    hostname: normalizeHostname(parsedUrl.hostname),
    pathname: parsedUrl.pathname || "/"
  };
}

export function matchesRemovalRuleScope(
  scope: CustomRemovalRuleScope,
  context: CustomRemovalRuleMatchContext
): boolean {
  const normalizedScope = normalizeRemovalRuleScope(scope);
  if (normalizedScope.hostname !== context.hostname) {
    return false;
  }

  if (normalizedScope.pathnamePrefix === "/") {
    return true;
  }

  return context.pathname === normalizedScope.pathnamePrefix ||
    context.pathname.startsWith(`${normalizedScope.pathnamePrefix}/`);
}

export function listRemovalSelectorsForUrl(rules: CustomRemovalRule[], url: string): string[] {
  const context = buildRemovalRuleMatchContext(url);
  return rules
    .filter((rule) => matchesRemovalRuleScope(rule.scope, context))
    .map((rule) => rule.selector)
    .filter(Boolean);
}

export function dedupeRemovalRuleDrafts(rules: CustomRemovalRuleDraft[]): CustomRemovalRuleDraft[] {
  const seen = new Set<string>();
  const deduped: CustomRemovalRuleDraft[] = [];

  for (const rule of rules) {
    const normalized = normalizeRemovalRuleDraft(rule);
    if (!normalized.selector || !normalized.sourceUrlSample) {
      continue;
    }

    const key = `${normalized.scope.hostname}|${normalized.scope.pathnamePrefix}|${normalized.selector}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(normalized);
  }

  return deduped;
}
