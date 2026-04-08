import { beforeEach, describe, expect, it, vi } from "vitest";

const addImage = vi.fn();
const addPage = vi.fn();
const output = vi.fn();
const downloadBlob = vi.fn();
const disposeCanvas = vi.fn();

vi.mock("jspdf", () => ({
  jsPDF: vi.fn().mockImplementation(() => ({
    addImage,
    addPage,
    output
  }))
}));

vi.mock("../exporters/download", () => ({
  downloadBlob,
  sanitizeFileName: (value: string) => value
}));

vi.mock("../exporters/capture-slices", () => ({
  captureElementSliceStream: vi.fn(),
  disposeCanvas,
  yieldToBrowserFrame: vi.fn().mockResolvedValue(undefined)
}));

describe("export image pdf", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    output.mockReturnValue(new Blob(["pdf"], { type: "application/pdf" }));
  });

  it("passes canvas objects to jsPDF without using data urls", async () => {
    const { captureElementSliceStream } = await import("../exporters/capture-slices");
    const toDataUrl = vi.fn();
    const canvas = {
      width: 800,
      height: 600,
      toDataURL: toDataUrl
    } as unknown as HTMLCanvasElement;

    vi.mocked(captureElementSliceStream).mockImplementation(async function* () {
      yield { canvas, offset: 0 };
    });

    const { exportImagePdf } = await import("../exporters/export-image-pdf");
    const result = await exportImagePdf(document.createElement("div"), "Demo");

    expect(addImage).toHaveBeenCalledWith(canvas, "JPEG", 0, 0, 800, 600, undefined, "FAST");
    expect(toDataUrl).not.toHaveBeenCalled();
    expect(disposeCanvas).toHaveBeenCalledWith(canvas);
    expect(downloadBlob).toHaveBeenCalledOnce();
    expect(result.ok).toBe(true);
  });

  it("releases canvas on exporter failure", async () => {
    const { captureElementSliceStream } = await import("../exporters/capture-slices");
    const canvas = {
      width: 800,
      height: 600
    } as unknown as HTMLCanvasElement;

    vi.mocked(captureElementSliceStream).mockImplementation(async function* () {
      yield { canvas, offset: 0 };
    });
    addImage.mockImplementationOnce(() => {
      throw new Error("boom");
    });

    const { exportImagePdf } = await import("../exporters/export-image-pdf");

    await expect(exportImagePdf(document.createElement("div"), "Demo")).rejects.toThrow("boom");
    expect(disposeCanvas).toHaveBeenCalledWith(canvas);
  });
});
