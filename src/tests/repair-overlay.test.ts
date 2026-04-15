import { afterEach, describe, expect, it } from "vitest";
import { enterRepairMode, exitRepairMode } from "../content/repair-overlay";

const ACTION_STATUS_ID = "content-exporter-repair-action-status";
const HOVER_HINT_ID = "content-exporter-repair-hover-hint";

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

describe("repair overlay", () => {
  afterEach(() => {
    exitRepairMode();
    document.body.innerHTML = "";
    document.documentElement.querySelector("#content-exporter-repair-overlay")?.remove();
    document.documentElement.querySelector("#content-exporter-repair-style")?.remove();
  });

  it("keeps action feedback after selection even when hover hint changes later", () => {
    document.body.innerHTML = `
      <article>
        <div id="related-box">相关推荐区域</div>
        <span id="plain-text">普通文本</span>
      </article>
    `;

    const relatedBox = document.querySelector<HTMLElement>("#related-box") as HTMLElement;
    const plainText = document.querySelector<HTMLElement>("#plain-text") as HTMLElement;
    mockRect(relatedBox, 280, 160);
    mockRect(plainText, 12, 12);

    enterRepairMode({
      onComplete: async () => {}
    });

    relatedBox.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    relatedBox.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(document.getElementById(ACTION_STATUS_ID)?.textContent).toBe("已加入本次排除列表，可继续点选或直接完成提取。");

    plainText.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));

    expect(document.getElementById(ACTION_STATUS_ID)?.textContent).toBe("已加入本次排除列表，可继续点选或直接完成提取。");
    expect(document.getElementById(HOVER_HINT_ID)?.textContent).toBe("当前悬停位置不适合作为新的可复用移除块。");
  });
});
