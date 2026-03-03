import html2canvas from "html2canvas";

export interface CaptureOptions {
  sliceHeight?: number;
  scale?: number;
}

export interface CapturedSlice {
  canvas: HTMLCanvasElement;
  offset: number;
}

async function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  if (images.length === 0) {
    return;
  }

  await Promise.all(
    images.map(
      (image) =>
        new Promise<void>((resolve) => {
          image.loading = "eager";
          if (image.complete) {
            resolve();
            return;
          }

          const onDone = () => resolve();
          image.addEventListener("load", onDone, { once: true });
          image.addEventListener("error", onDone, { once: true });

          setTimeout(resolve, 3000);
        })
    )
  );
}

export async function captureElementSlices(
  sourceElement: HTMLElement,
  options: CaptureOptions = {}
): Promise<CapturedSlice[]> {
  const sliceHeight = options.sliceHeight ?? 1600;
  const scale = options.scale ?? 2;
  const width = Math.max(Math.ceil(sourceElement.scrollWidth), 1);
  const totalHeight = Math.max(Math.ceil(sourceElement.scrollHeight), 1);

  const sandbox = document.createElement("div");
  sandbox.style.position = "fixed";
  sandbox.style.left = "-20000px";
  sandbox.style.top = "0";
  sandbox.style.width = `${width}px`;
  sandbox.style.height = `${Math.min(sliceHeight, totalHeight)}px`;
  sandbox.style.overflow = "hidden";
  sandbox.style.background = "#ffffff";
  sandbox.style.zIndex = "-1";

  const clone = sourceElement.cloneNode(true) as HTMLElement;
  clone.style.margin = "0";
  clone.style.width = `${width}px`;
  clone.style.transformOrigin = "top left";

  sandbox.appendChild(clone);
  document.body.appendChild(sandbox);

  try {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    await waitForImages(clone);

    const slices: CapturedSlice[] = [];

    for (let offset = 0; offset < totalHeight; offset += sliceHeight) {
      const currentHeight = Math.min(sliceHeight, totalHeight - offset);
      sandbox.style.height = `${currentHeight}px`;
      clone.style.transform = `translateY(-${offset}px)`;

      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const canvas = await html2canvas(sandbox, {
        scale,
        useCORS: true,
        backgroundColor: "#ffffff",
        width,
        height: currentHeight,
        windowWidth: width,
        windowHeight: currentHeight
      });

      slices.push({ canvas, offset });
    }

    return slices;
  } finally {
    sandbox.remove();
  }
}
