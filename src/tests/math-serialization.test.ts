import { describe, expect, it } from "vitest";
import {
  renderLatexTextToMathHtml,
  serializeMathElement,
  serializeMathNode,
  textContentWithoutMathDuplicates
} from "../content/math-serialization";

function parseElement(html: string): Element {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const element = doc.body.firstElementChild;
  if (!element) {
    throw new Error("fixture did not produce an element");
  }
  return element;
}

describe("math serialization", () => {
  it("renders inline and display latex delimiters into ce-math MathML", () => {
    const inline = renderLatexTextToMathHtml("Before \\(a^2 + b^2 = c^2\\) after");
    expect(inline).toContain("Before ");
    expect(inline).toContain("ce-math-inline");
    expect(inline).toContain("<math");
    expect(inline).toContain("after");
    expect(inline).not.toContain("\\(a^2 + b^2 = c^2\\)");

    const display = renderLatexTextToMathHtml("\\[\\frac{\\partial L}{\\partial c}=\\frac{1}{a}\\]");
    expect(display).toContain("ce-math-display");
    expect(display).toContain("<mfrac>");
    expect(display).not.toContain("\\frac{\\partial L}{\\partial c}");
  });

  it("serializes katex by using mathml instead of duplicated visual html", () => {
    const element = parseElement(`
      <span class="katex">
        <span class="katex-mathml">
          <math xmlns="http://www.w3.org/1998/Math/MathML">
            <semantics>
              <mrow><msub><mi>D</mi><mi>KL</mi></msub></mrow>
              <annotation encoding="application/x-tex">D_{KL}</annotation>
            </semantics>
          </math>
        </span>
        <span class="katex-html" aria-hidden="true">
          <span>D</span><span>KL</span><span>D_{KL}</span>
        </span>
      </span>
    `);

    const serialized = serializeMathElement(element);
    expect(serialized).not.toBeNull();
    expect(serialized?.html).toContain("ce-math-inline");
    expect(serialized?.html).toContain("<math");
    expect(serialized?.html).toContain("<msub>");
    expect(serialized?.html).not.toContain("katex-html");
    expect(serialized?.text).toBe("D_{KL}");
  });

  it("serializes mathjax data-mathml without recursing into chtml tokens", () => {
    const element = parseElement(`
      <span
        class="MathJax"
        data-mathml="&lt;math xmlns=&quot;http://www.w3.org/1998/Math/MathML&quot;&gt;&lt;mfrac&gt;&lt;mi&gt;a&lt;/mi&gt;&lt;mi&gt;b&lt;/mi&gt;&lt;/mfrac&gt;&lt;/math&gt;"
      >
        <span aria-hidden="true">ab\\frac{a}{b}</span>
      </span>
    `);

    const serialized = serializeMathElement(element);
    expect(serialized).not.toBeNull();
    expect(serialized?.html).toContain("ce-math-inline");
    expect(serialized?.html).toContain("<mfrac>");
    expect(serialized?.html).not.toContain("aria-hidden");
    expect(serialized?.text).toBe("ab");
  });

  it("serializes native math elements and removes annotation from output", () => {
    const element = parseElement(`
      <math xmlns="http://www.w3.org/1998/Math/MathML" display="block">
        <semantics>
          <mrow><mi>x</mi><mo>=</mo><mn>1</mn></mrow>
          <annotation encoding="application/x-tex">x=1</annotation>
        </semantics>
      </math>
    `);

    const serialized = serializeMathElement(element);
    expect(serialized).not.toBeNull();
    expect(serialized?.html).toContain("ce-math-display");
    expect(serialized?.html).toContain("<math");
    expect(serialized?.html).not.toContain("<annotation");
    expect(serialized?.text).toBe("x=1");
  });

  it("treats strong standalone x-style tex text as display math", () => {
    const node = document.createTextNode(
      "\\nabla_\\theta J_{\\text{OPD}}(\\theta) = \\mathbb{E}_{x,\\hat{y} \\sim \\pi_\\theta(\\cdot \\mid x)} \\left[\\sum_t \\bigl(\\log \\pi_T(\\hat{y}_t \\mid \\hat{y}_{<t}) - \\log \\pi_\\theta(\\hat{y}_t \\mid \\hat{y}_{<t})\\bigr)\\right]"
    );

    const html = serializeMathNode(node, { allowBareTex: true });
    expect(html).toContain("ce-math-display");
    expect(html).toContain("<math");
    expect(html).not.toContain("\\nabla_\\theta");
  });

  it("does not render code samples, short plain text, or dollar amounts", () => {
    expect(renderLatexTextToMathHtml("Price is $19.99 and path is C:\\\\tmp")).toBe(
      "Price is $19.99 and path is C:\\\\tmp"
    );
    expect(serializeMathNode(document.createTextNode("plain theta text"), { allowBareTex: true })).toBeNull();

    const code = parseElement("<code>literal \\(do_not_render\\)</code>");
    expect(serializeMathElement(code)).toBeNull();
    expect(serializeMathNode(code.firstChild as Text, { allowBareTex: true })).toBeNull();
  });

  it("extracts text without duplicated katex or mathjax visual layers", () => {
    const root = parseElement(`
      <p>
        Loss
        <span class="katex">
          <span class="katex-mathml">
            <math><semantics><mrow><mi>L</mi></mrow><annotation encoding="application/x-tex">L</annotation></semantics></math>
          </span>
          <span class="katex-html" aria-hidden="true">LL</span>
        </span>
        improves.
        Ratio
        <span class="MathJax">
          <span aria-hidden="true">ab\\frac{a}{b}</span>
          <math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>
        </span>
        stabilizes.
      </p>
    `);

    expect(textContentWithoutMathDuplicates(root)).toBe("Loss L improves. Ratio ab stabilizes.");
  });
});
