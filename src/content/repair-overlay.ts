import type { ExtractionRulePayload, RepairSessionState } from "../shared/types";
import {
  buildStableRemovalRuleDraft,
  findRepairCandidate,
  makeRepairTemporarySelector,
  markRepairSelected,
  summarizeRepairElement,
  unmarkRepairSelected
} from "./repair-dom";

interface RepairSelection {
  element: HTMLElement;
  selectionId: string;
  temporarySelector: string;
  persistRule: ReturnType<typeof buildStableRemovalRuleDraft>;
}

interface EnterRepairModeOptions {
  onComplete: (payload: ExtractionRulePayload, state: RepairSessionState) => Promise<void>;
}

interface RepairOverlayController {
  enter: (options: EnterRepairModeOptions) => void;
  exit: () => void;
  isActive: () => boolean;
}

const ROOT_ID = "content-exporter-repair-overlay";
const TOOLBAR_ID = "content-exporter-repair-toolbar";
const HIGHLIGHT_ID = "content-exporter-repair-highlight";
const STYLE_ID = "content-exporter-repair-style";
const COUNT_ID = "content-exporter-repair-count";
const ACTION_STATUS_ID = "content-exporter-repair-action-status";
const HOVER_HINT_ID = "content-exporter-repair-hover-hint";

function createController(): RepairOverlayController {
  let active = false;
  let currentCandidate: HTMLElement | null = null;
  let completeHandler: EnterRepairModeOptions["onComplete"] | null = null;
  let pending = false;
  const selections: RepairSelection[] = [];

  function ensureStyle(): void {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${ROOT_ID} {
        position: fixed;
        inset: 0;
        z-index: 2147483646;
        pointer-events: none;
        font-family: "Noto Sans SC", "PingFang SC", sans-serif;
      }

      #${HIGHLIGHT_ID} {
        position: fixed;
        display: none;
        border: 2px solid rgba(21, 128, 61, 0.95);
        background: rgba(21, 128, 61, 0.16);
        border-radius: 10px;
        box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7) inset;
      }

      #${TOOLBAR_ID} {
        position: fixed;
        top: 16px;
        right: 16px;
        width: 320px;
        border-radius: 14px;
        background: rgba(15, 23, 42, 0.92);
        color: #f8fafc;
        padding: 14px;
        box-shadow: 0 24px 48px rgba(15, 23, 42, 0.28);
        pointer-events: auto;
      }

      #${TOOLBAR_ID} h2 {
        margin: 0 0 8px;
        font-size: 15px;
      }

      #${TOOLBAR_ID} p {
        margin: 0;
        font-size: 12px;
        line-height: 1.45;
        color: rgba(226, 232, 240, 0.9);
      }

      #${TOOLBAR_ID} .ce-repair-toolbar-row {
        display: flex;
        gap: 8px;
        margin-top: 12px;
      }

      #${TOOLBAR_ID} button {
        flex: 1;
        border: none;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }

      #${TOOLBAR_ID} button[data-variant="primary"] {
        background: linear-gradient(135deg, #166534, #15803d);
        color: #ffffff;
      }

      #${TOOLBAR_ID} button[data-variant="secondary"] {
        background: rgba(148, 163, 184, 0.18);
        color: #e2e8f0;
      }

      #${TOOLBAR_ID} button:disabled {
        opacity: 0.55;
        cursor: wait;
      }

      [data-content-exporter-repair-id] {
        outline: 2px solid rgba(250, 204, 21, 0.95) !important;
        outline-offset: 2px !important;
      }
    `;
    document.documentElement.appendChild(style);
  }

  function ensureOverlay(): {
    root: HTMLElement;
    highlight: HTMLElement;
    toolbar: HTMLElement;
    actionStatus: HTMLElement;
    hoverHint: HTMLElement;
    count: HTMLElement;
  } {
    ensureStyle();

    let root = document.getElementById(ROOT_ID) as HTMLElement | null;
    if (!root) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      root.innerHTML = `
        <div id="${HIGHLIGHT_ID}"></div>
        <div id="${TOOLBAR_ID}">
          <h2>交互修正提取</h2>
          <p>把鼠标移到误识别区域上即可高亮，点击后加入本次排除列表。</p>
          <p id="${COUNT_ID}"></p>
          <p id="${ACTION_STATUS_ID}"></p>
          <p id="${HOVER_HINT_ID}"></p>
          <div class="ce-repair-toolbar-row">
            <button type="button" data-action="finish" data-variant="primary">完成并提取</button>
            <button type="button" data-action="undo" data-variant="secondary">撤销上一步</button>
            <button type="button" data-action="exit" data-variant="secondary">退出</button>
          </div>
        </div>
      `;
      document.documentElement.appendChild(root);
    }

    return {
      root,
      highlight: root.querySelector<HTMLElement>(`#${HIGHLIGHT_ID}`) as HTMLElement,
      toolbar: root.querySelector<HTMLElement>(`#${TOOLBAR_ID}`) as HTMLElement,
      actionStatus: root.querySelector<HTMLElement>(`#${ACTION_STATUS_ID}`) as HTMLElement,
      hoverHint: root.querySelector<HTMLElement>(`#${HOVER_HINT_ID}`) as HTMLElement,
      count: root.querySelector<HTMLElement>(`#${COUNT_ID}`) as HTMLElement
    };
  }

  function updateActionStatus(message = ""): void {
    const { actionStatus } = ensureOverlay();
    actionStatus.textContent = message;
  }

  function updateHoverHint(message = ""): void {
    const { hoverHint } = ensureOverlay();
    hoverHint.textContent = message;
  }

  function updateToolbarCounts(): void {
    const { count, toolbar } = ensureOverlay();
    const persistableCount = selections.filter((selection) => Boolean(selection.persistRule)).length;
    count.textContent = `已选择 ${selections.length} 个区域，其中 ${persistableCount} 个可沉淀为站点规则。`;

    const finishButton = toolbar.querySelector<HTMLButtonElement>('button[data-action="finish"]');
    const undoButton = toolbar.querySelector<HTMLButtonElement>('button[data-action="undo"]');
    if (finishButton) {
      finishButton.disabled = pending || selections.length === 0;
    }
    if (undoButton) {
      undoButton.disabled = pending || selections.length === 0;
    }
  }

  function renderHighlight(element: HTMLElement | null): void {
    const { highlight } = ensureOverlay();
    if (!element) {
      highlight.style.display = "none";
      return;
    }

    const rect = element.getBoundingClientRect();
    highlight.style.display = "block";
    highlight.style.top = `${rect.top}px`;
    highlight.style.left = `${rect.left}px`;
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;
  }

  function resetSelections(): void {
    while (selections.length > 0) {
      const selection = selections.pop();
      if (selection) {
        unmarkRepairSelected(selection.element);
      }
    }
  }

  function cleanup(): void {
    currentCandidate = null;
    pending = false;
    completeHandler = null;
    resetSelections();
    renderHighlight(null);
    document.removeEventListener("mousemove", handleMouseMove, true);
    document.removeEventListener("click", handleClick, true);
    document.removeEventListener("keydown", handleKeyDown, true);
    const root = document.getElementById(ROOT_ID);
    root?.remove();
    active = false;
  }

  function handleMouseMove(event: MouseEvent): void {
    if (!active || pending) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(`#${TOOLBAR_ID}`)) {
      return;
    }

    currentCandidate = findRepairCandidate(target, {
      width: window.innerWidth,
      height: window.innerHeight
    });
    renderHighlight(currentCandidate);

    if (currentCandidate) {
      const summary = summarizeRepairElement(currentCandidate);
      updateHoverHint(summary.detectedText ? `当前候选：${summary.detectedText}` : "当前候选区域可点击移除。");
    } else {
      updateHoverHint("当前悬停位置不适合作为新的可复用移除块。");
    }
  }

  function pushSelection(element: HTMLElement): void {
    if (selections.some((selection) => selection.element === element)) {
      updateActionStatus("这个区域已经加入排除列表。");
      return;
    }

    const selectionId = `ce-repair-${Date.now()}-${selections.length}`;
    markRepairSelected(element, selectionId);
    selections.push({
      element,
      selectionId,
      temporarySelector: makeRepairTemporarySelector(selectionId),
      persistRule: buildStableRemovalRuleDraft(element, location.href)
    });
    updateToolbarCounts();
    updateActionStatus("已加入本次排除列表，可继续点选或直接完成提取。");
  }

  async function finishSelection(): Promise<void> {
    if (!completeHandler || selections.length === 0 || pending) {
      return;
    }

    pending = true;
    updateToolbarCounts();
    updateActionStatus("正在提取修正后的正文...");
    updateHoverHint("");

    try {
      await completeHandler(
        {
          temporarySelectors: selections.map((selection) => selection.temporarySelector),
          persistRules: selections.flatMap((selection) => (selection.persistRule ? [selection.persistRule] : []))
        },
        {
          selectedCount: selections.length,
          persistableCount: selections.filter((selection) => Boolean(selection.persistRule)).length
        }
      );
      cleanup();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pending = false;
      updateToolbarCounts();
      updateActionStatus(`修正提取失败：${message}`);
    }
  }

  function undoSelection(): void {
    if (pending) {
      return;
    }

    const selection = selections.pop();
    if (!selection) {
      return;
    }

    unmarkRepairSelected(selection.element);
    updateToolbarCounts();
    updateActionStatus("已撤销上一步选择。");
  }

  function handleClick(event: MouseEvent): void {
    if (!active) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest<HTMLButtonElement>(`#${TOOLBAR_ID} button[data-action]`);
    if (button) {
      event.preventDefault();
      event.stopPropagation();

      const action = button.dataset.action;
      if (action === "finish") {
        void finishSelection();
      } else if (action === "undo") {
        undoSelection();
      } else if (action === "exit") {
        cleanup();
      }
      return;
    }

    if (target?.closest(`#${TOOLBAR_ID}`) || !currentCandidate || pending) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    pushSelection(currentCandidate);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!active || pending) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      cleanup();
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undoSelection();
    }
  }

  return {
    enter(options) {
      if (active) {
        updateToolbarStatus("修正模式已开启。");
        return;
      }

      active = true;
      completeHandler = options.onComplete;
      ensureOverlay();
      updateToolbarCounts();
      updateActionStatus("点击误识别区域即可加入本次排除列表。");
      updateHoverHint("");
      document.addEventListener("mousemove", handleMouseMove, true);
      document.addEventListener("click", handleClick, true);
      document.addEventListener("keydown", handleKeyDown, true);
    },
    exit() {
      if (!active) {
        return;
      }
      cleanup();
    },
    isActive() {
      return active;
    }
  };
}

const repairOverlayController = createController();

export function enterRepairMode(options: EnterRepairModeOptions): void {
  repairOverlayController.enter(options);
}

export function exitRepairMode(): void {
  repairOverlayController.exit();
}

export function isRepairModeActive(): boolean {
  return repairOverlayController.isActive();
}
