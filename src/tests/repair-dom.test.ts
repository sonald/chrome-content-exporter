import { describe, expect, it } from "vitest";
import {
  buildStableRemovalRuleDraft,
  findRepairCandidate,
  isSelectableRepairElement,
  makeRepairTemporarySelector,
  summarizeRepairElement
} from "../content/repair-dom";

function mockRect(element: HTMLElement, width: number, height: number): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    value: () => ({
      width,
      height,
      top: 10,
      left: 12,
      right: 12 + width,
      bottom: 10 + height,
      x: 12,
      y: 10,
      toJSON: () => ({})
    }),
    configurable: true
  });
}

describe("repair dom helpers", () => {
  it("finds the nearest selectable repair candidate", () => {
    document.body.innerHTML = `
      <main>
        <section class="article-shell">
          <div id="related-box"><span>相关推荐</span></div>
        </section>
      </main>
    `;

    const relatedBox = document.querySelector<HTMLElement>("#related-box") as HTMLElement;
    const span = relatedBox.querySelector("span") as HTMLElement;
    mockRect(relatedBox, 280, 160);

    const candidate = findRepairCandidate(span, { width: 1280, height: 720 });
    expect(candidate).toBe(relatedBox);
    expect(isSelectableRepairElement(relatedBox, { width: 1280, height: 720 })).toBe(true);
  });

  it("rejects oversized top-level containers", () => {
    document.body.innerHTML = `<div id="huge">正文整体</div>`;
    const huge = document.querySelector<HTMLElement>("#huge") as HTMLElement;
    mockRect(huge, 1240, 700);

    expect(isSelectableRepairElement(huge, { width: 1280, height: 720 })).toBe(false);
  });

  it("builds a stable removal rule draft from id, data attributes or classes", () => {
    document.body.innerHTML = `
      <article>
        <nav id="left-toc" class="left-toc">目录</nav>
      </article>
    `;

    const nav = document.querySelector("nav") as HTMLElement;
    const rule = buildStableRemovalRuleDraft(nav, "https://example.com/blog/post-name");
    expect(rule).toMatchObject({
      scope: { hostname: "example.com", pathnamePrefix: "/blog" },
      selector: "#left-toc",
      sourceUrlSample: "https://example.com/blog/post-name"
    });
  });

  it("tries deeper stable class combinations when broad utility classes are not unique enough", () => {
    document.body.innerHTML = `
      <section>
        <div class="flex flex-row">A</div>
        <div class="flex flex-row">B</div>
        <div class="flex flex-row">C</div>
        <div class="flex flex-row">D</div>
        <div class="flex flex-row gap-1.5 items-center">Target</div>
      </section>
    `;

    const target = Array.from(document.querySelectorAll<HTMLElement>('div')).find((node) => node.textContent === 'Target') as HTMLElement;
    const rule = buildStableRemovalRuleDraft(target, "https://example.com/blog/post-name");

    expect(rule?.selector).toBe("div.flex.flex-row.gap-1\\.5");
  });

  it("summarizes selected repair elements and builds temporary selectors", () => {
    document.body.innerHTML = `<aside aria-label="推荐阅读">这里是推荐内容</aside>`;
    const aside = document.querySelector("aside") as HTMLElement;

    expect(makeRepairTemporarySelector("repair-1")).toBe('[data-content-exporter-repair-id="repair-1"]');
    expect(summarizeRepairElement(aside)).toEqual({
      label: "推荐阅读",
      detectedText: "这里是推荐内容"
    });
  });
});
