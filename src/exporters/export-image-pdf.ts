import { jsPDF } from "jspdf";
import type { ExportResult } from "../shared/types";
import { captureElementSliceStream, disposeCanvas, yieldToBrowserFrame } from "./capture-slices";
import { downloadBlob, sanitizeFileName } from "./download";

export async function exportImagePdf(root: HTMLElement, title: string): Promise<ExportResult> {
  let pdf: jsPDF | null = null;
  let sliceCount = 0;

  for await (const { canvas } of captureElementSliceStream(root, { sliceHeight: 1400, scale: 2 })) {
    try {
      if (!pdf) {
        pdf = new jsPDF({
          orientation: canvas.width > canvas.height ? "landscape" : "portrait",
          unit: "px",
          format: [canvas.width, canvas.height],
          compress: true
        });
      } else {
        pdf.addPage(
          [canvas.width, canvas.height],
          canvas.width > canvas.height ? "landscape" : "portrait"
        );
      }

      pdf.addImage(canvas, "JPEG", 0, 0, canvas.width, canvas.height, undefined, "FAST");
      sliceCount += 1;
    } finally {
      disposeCanvas(canvas);
    }

    await yieldToBrowserFrame();
  }

  if (!pdf || sliceCount === 0) {
    return {
      ok: false,
      error: "没有可导出的内容。"
    };
  }

  const blob = pdf.output("blob");
  const fileName = `${sanitizeFileName(title)}-visual.pdf`;
  await downloadBlob(blob, fileName);

  return {
    ok: true,
    fileName,
    warning: sliceCount > 12 ? "文档较长，导出为多页图片 PDF。" : undefined
  };
}
