import { jsPDF } from "jspdf";
import type { ExportResult } from "../shared/types";
import { captureElementSlices } from "./capture-slices";
import { downloadBlob, sanitizeFileName } from "./download";

export async function exportImagePdf(root: HTMLElement, title: string): Promise<ExportResult> {
  const slices = await captureElementSlices(root, { sliceHeight: 1400, scale: 2 });
  if (slices.length === 0) {
    return {
      ok: false,
      error: "没有可导出的内容。"
    };
  }

  const first = slices[0].canvas;
  const pdf = new jsPDF({
    orientation: first.width > first.height ? "landscape" : "portrait",
    unit: "px",
    format: [first.width, first.height],
    compress: true
  });

  slices.forEach(({ canvas }, index) => {
    if (index > 0) {
      pdf.addPage(
        [canvas.width, canvas.height],
        canvas.width > canvas.height ? "landscape" : "portrait"
      );
    }

    const image = canvas.toDataURL("image/jpeg", 0.93);
    pdf.addImage(image, "JPEG", 0, 0, canvas.width, canvas.height, undefined, "FAST");
  });

  const blob = pdf.output("blob");
  const fileName = `${sanitizeFileName(title)}-visual.pdf`;
  await downloadBlob(blob, fileName);

  return {
    ok: true,
    fileName,
    warning: slices.length > 12 ? "文档较长，导出为多页图片 PDF。" : undefined
  };
}
