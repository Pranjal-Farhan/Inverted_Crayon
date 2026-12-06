import "server-only";
import { uploadToImgBb } from "@/lib/imgbb";

// Same limits as product photos (src/lib/product-images.ts): ImgBB's own cap is ~32MB, and SVG is
// refused because it can carry scripts.
export const MAX_GUIDE_IMAGE_BYTES = 20 * 1024 * 1024;

export type GuideImageResult = { ok: true; url: string } | { ok: false; status: number; error: string };

/** Validates one size-chart picture and sends it to ImgBB. Reports problems as data so the admin sees
 * exactly what went wrong. Nothing is stored here: the URL goes into the size guide's own data when
 * the guide (or the product) is saved. */
export async function addSizeGuideImage(file: File): Promise<GuideImageResult> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    return { ok: false, status: 415, error: "Only JPG, PNG, WEBP, GIF or AVIF pictures are accepted." };
  }
  if (file.size > MAX_GUIDE_IMAGE_BYTES) {
    return { ok: false, status: 413, error: `Over the ${MAX_GUIDE_IMAGE_BYTES / (1024 * 1024)}MB per-picture limit.` };
  }
  try {
    return { ok: true, url: await uploadToImgBb(file) };
  } catch (e) {
    console.error(`[size-guide-images] ImgBB upload failed (${file.name}, ${file.size} bytes):`, e);
    return { ok: false, status: 502, error: e instanceof Error ? e.message : "The image host rejected the upload." };
  }
}
