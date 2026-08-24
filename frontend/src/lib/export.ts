// Frame exports. Both run entirely in the browser off the board's own markup.

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadHtml(html: string, filename: string): void {
  triggerDownload(new Blob([html], { type: "text/html" }), filename);
}

/**
 * Rasterise a board by drawing its markup through an SVG foreignObject.
 * Everything the board loads from another origin (CDN stylesheets, remote
 * images, webfonts) is unavailable inside that SVG, so those render blank.
 */
export async function downloadPng(
  doc: Document,
  width: number,
  height: number,
  filename: string,
  scale = 2,
): Promise<void> {
  const root = doc.documentElement.cloneNode(true) as HTMLElement;
  root.querySelectorAll("[data-designer-selected], [data-designer-hover], [data-designer-dragging]").forEach((node) => {
    node.removeAttribute("data-designer-selected");
    node.removeAttribute("data-designer-hover");
    node.removeAttribute("data-designer-dragging");
  });
  root.querySelectorAll("style[data-designer-editor], script[data-designer], script").forEach((node) => node.remove());
  root.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");

  const serialized = new XMLSerializer().serializeToString(root);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<foreignObject x="0" y="0" width="${width}" height="${height}">${serialized}</foreignObject></svg>`;

  const image = new Image();
  image.crossOrigin = "anonymous";
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not rasterise this frame"));
    image.src = source;
  });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.drawImage(image, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode PNG");
  triggerDownload(blob, filename);
}
