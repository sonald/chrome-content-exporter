import type { ExportResult } from "../shared/types";
import { captureElementSliceStream, disposeCanvas, yieldToBrowserFrame } from "./capture-slices";
import { canvasToBlob, downloadBlob, sanitizeFileName } from "./download";

const MAX_PART_HEIGHT = 28000;
const SLICE_HEIGHT = 1600;
const CAPTURE_SCALE = 2;

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function trimCanvas(canvas: HTMLCanvasElement, targetHeight: number): HTMLCanvasElement {
  if (targetHeight >= canvas.height) {
    return canvas;
  }

  const trimmed = createCanvas(canvas.width, targetHeight);
  const ctx = trimmed.getContext("2d");
  if (!ctx) {
    return canvas;
  }

  ctx.drawImage(canvas, 0, 0, canvas.width, targetHeight, 0, 0, canvas.width, targetHeight);
  return trimmed;
}

export async function exportLongImage(root: HTMLElement, title: string): Promise<ExportResult> {
  const totalHeight = Math.max(Math.ceil(root.scrollHeight), 1) * CAPTURE_SCALE;
  const expectedPartCount = Math.max(Math.ceil(totalHeight / MAX_PART_HEIGHT), 1);
  const baseName = sanitizeFileName(title);

  let current: HTMLCanvasElement | null = null;
  let currentCtx: CanvasRenderingContext2D | null = null;
  let currentY = 0;
  let partIndex = 0;
  let sliceCount = 0;

  async function flushCurrentPart(forceTrim: boolean): Promise<void> {
    if (!current) {
      return;
    }

    const outputCanvas = forceTrim && currentY > 0 ? trimCanvas(current, currentY) : current;
    const blob = await canvasToBlob(outputCanvas, "image/png");
    const fileName = expectedPartCount === 1
      ? `${baseName}-long.png`
      : `${baseName}-long-part-${partIndex + 1}.png`;
    await downloadBlob(blob, fileName);

    if (outputCanvas !== current) {
      disposeCanvas(outputCanvas);
    }
    disposeCanvas(current);
    current = null;
    currentCtx = null;
    currentY = 0;
    partIndex += 1;
  }

  for await (const { canvas } of captureElementSliceStream(root, { sliceHeight: SLICE_HEIGHT, scale: CAPTURE_SCALE })) {
    sliceCount += 1;

    try {
      if (!current) {
        current = createCanvas(canvas.width, MAX_PART_HEIGHT);
        currentCtx = current.getContext("2d");
        if (!currentCtx) {
          disposeCanvas(current);
          return {
            ok: false,
            error: "无法创建导出画布。"
          };
        }

        currentCtx.fillStyle = "#ffffff";
        currentCtx.fillRect(0, 0, current.width, current.height);
      }

      let srcY = 0;
      let remain = canvas.height;

      while (remain > 0) {
        const room = MAX_PART_HEIGHT - currentY;
        if (room === 0) {
          await flushCurrentPart(false);

          current = createCanvas(canvas.width, MAX_PART_HEIGHT);
          currentCtx = current.getContext("2d");
          if (!currentCtx) {
            disposeCanvas(current);
            return {
              ok: false,
              error: "无法创建导出画布。"
            };
          }

          currentCtx.fillStyle = "#ffffff";
          currentCtx.fillRect(0, 0, current.width, current.height);
        }

        if (!currentCtx) {
          return {
            ok: false,
            error: "无法创建导出画布。"
          };
        }

        const drawHeight = Math.min(MAX_PART_HEIGHT - currentY, remain);
        currentCtx.drawImage(canvas, 0, srcY, canvas.width, drawHeight, 0, currentY, canvas.width, drawHeight);

        currentY += drawHeight;
        srcY += drawHeight;
        remain -= drawHeight;
      }
    } finally {
      disposeCanvas(canvas);
    }

    await yieldToBrowserFrame();
  }

  if (sliceCount === 0) {
    return {
      ok: false,
      error: "没有可导出的内容。"
    };
  }

  if (currentY > 0) {
    await flushCurrentPart(true);
  }

  return {
    ok: true,
    fileName: expectedPartCount === 1 ? `${baseName}-long.png` : `${baseName}-long-part-*.png`,
    warning: expectedPartCount > 1 ? `内容过长，已拆分为 ${expectedPartCount} 张长图。` : undefined
  };
}
