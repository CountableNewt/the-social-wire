const MAX_THUMB_BYTES = 1_000_000;
const MAX_EDGE = 2000;
const UPLOADABLE = ["image/jpeg", "image/png", "image/webp"];

/**
 * Bluesky link-card thumbnails are capped at 1 MB. Publisher `og:image` files
 * are often larger (or AVIF/GIF), so re-encode them as JPEG like the native
 * client instead of dropping the thumbnail.
 */
export async function prepareCardThumb(blob: Blob): Promise<Blob | undefined> {
  if (!blob.size) return;
  if (UPLOADABLE.includes(blob.type) && blob.size <= MAX_THUMB_BYTES) return blob;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return;
  let image: ImageBitmap;
  try { image = await createImageBitmap(blob, { imageOrientation: "from-image" }); } catch { return; }
  try {
    if (!image.width || !image.height) return;
    let scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    for (let attempt = 0; attempt < 5; attempt++) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return;
      // JPEG has no alpha; paint transparent PNG/WebP regions white.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const output = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85 - attempt * 0.08));
      if (output && output.size > 0 && output.size <= MAX_THUMB_BYTES) return output;
      scale *= 0.75;
    }
  } finally { image.close(); }
}
