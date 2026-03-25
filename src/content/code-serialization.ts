import { escapeAttr, escapeHtml } from "./extract-helpers";

export function sanitizeCodeStyleValue(styleValue: string): string {
  const safeRules: string[] = [];

  for (const declaration of styleValue.split(";")) {
    const [rawProperty, ...rawValueParts] = declaration.split(":");
    const property = rawProperty?.trim().toLowerCase();
    const value = rawValueParts.join(":").trim().replace(/\s+/g, " ");
    if (!property || !value) {
      continue;
    }

    const isColorValue = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\)|[a-z]+)$/i.test(value);

    if ((property === "color" || property === "background-color") && isColorValue) {
      safeRules.push(`${property}: ${value}`);
      continue;
    }

    if (property === "font-weight" && /^(normal|bold|[1-9]00)$/i.test(value)) {
      safeRules.push(`${property}: ${value}`);
      continue;
    }

    if (property === "font-style" && /^(normal|italic|oblique)$/i.test(value)) {
      safeRules.push(`${property}: ${value}`);
      continue;
    }

    if (property === "text-decoration" && /^(none|underline|line-through|underline line-through)$/i.test(value)) {
      safeRules.push(`${property}: ${value}`);
    }
  }

  return safeRules.join("; ");
}

export function buildSafeComputedCodeStyle(element: Element): string {
  const computed = getComputedStyle(element);
  const declarations: string[] = [];

  const color = computed.color?.trim();
  if (color && color !== "rgb(36, 36, 36)" && color !== "rgb(17, 24, 39)" && color !== "rgb(15, 23, 42)") {
    declarations.push(`color:${color}`);
  }

  const backgroundColor = computed.backgroundColor?.trim();
  if (backgroundColor && backgroundColor !== "rgba(0, 0, 0, 0)" && backgroundColor !== "transparent") {
    declarations.push(`background-color:${backgroundColor}`);
  }

  const fontWeight = computed.fontWeight?.trim();
  if (fontWeight && fontWeight !== "400") {
    declarations.push(`font-weight:${fontWeight}`);
  }

  const fontStyle = computed.fontStyle?.trim();
  if (fontStyle && fontStyle !== "normal") {
    declarations.push(`font-style:${fontStyle}`);
  }

  const textDecoration = computed.textDecorationLine?.trim();
  if (textDecoration && textDecoration !== "none") {
    declarations.push(`text-decoration:${textDecoration}`);
  }

  return declarations.join("; ");
}

interface SerializeCodeNodeOptions {
  resolveStyle?: (element: Element) => string;
}

export function serializeCodeNode(node: Node, options: SerializeCodeNodeOptions = {}): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "");
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") {
    return "<br />";
  }

  const body = Array.from(element.childNodes).map((child) => serializeCodeNode(child, options)).join("");
  if (tag !== "span") {
    return body;
  }

  const className = (element.getAttribute("class") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => /^[a-z0-9_-]+$/i.test(token))
    .join(" ");
  const inlineStyle = sanitizeCodeStyleValue(element.getAttribute("style") ?? "");
  const resolvedStyle = sanitizeCodeStyleValue(options.resolveStyle?.(element) ?? "");
  const style = resolvedStyle || inlineStyle;
  const attrs = [className ? `class="${escapeAttr(className)}"` : "", style ? `style="${escapeAttr(style)}"` : ""]
    .filter(Boolean)
    .join(" ");

  return attrs ? `<span ${attrs}>${body}</span>` : `<span>${body}</span>`;
}
