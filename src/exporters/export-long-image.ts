import type { ExportResult } from "../shared/types";
import { captureElementSlices } from "./capture-slices";
import { canvasToBlob, downloadBlob, sanitizeFileName } from "./download";

const MAX_PART_HEIGHT = 28000;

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
  const slices = await captureElementSlices(root, { sliceHeight: 1600, scale: 2 });
  if (slices.length === 0) {
    return {
      ok: false,
      error: "没有可导出的内容。"
    };
  }

  const width = slices[0].canvas.width;
  const partCanvases: HTMLCanvasElement[] = [];

  let current = createCanvas(width, MAX_PART_HEIGHT);
  let currentCtx = current.getContext("2d");
  if (!currentCtx) {
    return {
      ok: false,
      error: "无法创建导出画布。"
    };
  }

  currentCtx.fillStyle = "#ffffff";
  currentCtx.fillRect(0, 0, current.width, current.height);

  let currentY = 0;

  for (const { canvas } of slices) {
    let srcY = 0;
    let remain = canvas.height;

    while (remain > 0) {
      const room = MAX_PART_HEIGHT - currentY;
      if (room === 0) {
        partCanvases.push(current);
        current = createCanvas(width, MAX_PART_HEIGHT);
        currentCtx = current.getContext("2d");
        if (!currentCtx) {
          return {
            ok: false,
            error: "无法创建导出画布。"
          };
        }

        currentCtx.fillStyle = "#ffffff";
        currentCtx.fillRect(0, 0, current.width, current.height);
        currentY = 0;
      }

      const drawHeight = Math.min(room, remain);
      currentCtx.drawImage(canvas, 0, srcY, canvas.width, drawHeight, 0, currentY, width, drawHeight);

      currentY += drawHeight;
      srcY += drawHeight;
      remain -= drawHeight;
    }
  }

  if (currentY > 0) {
    partCanvases.push(trimCanvas(current, currentY));
  }

  const baseName = sanitizeFileName(title);

  if (partCanvases.length === 1) {
    const blob = await canvasToBlob(partCanvases[0], "image/png");
    const fileName = `${baseName}-long.png`;
    await downloadBlob(blob, fileName);
    return { ok: true, fileName };
  }

  for (let index = 0; index < partCanvases.length; index += 1) {
    const blob = await canvasToBlob(partCanvases[index], "image/png");
    const fileName = `${baseName}-long-part-${index + 1}.png`;
    await downloadBlob(blob, fileName);
  }

  return {
    ok: true,
    fileName: `${baseName}-long-part-*.png`,
    warning: `内容过长，已拆分为 ${partCanvases.length} 张长图。`
  };
}
