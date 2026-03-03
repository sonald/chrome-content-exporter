import type { ExportResult } from "../shared/types";

export async function exportPrintPdf(): Promise<ExportResult> {
  window.print();
  return {
    ok: true,
    warning: "请在打印窗口选择“另存为 PDF”。"
  };
}
