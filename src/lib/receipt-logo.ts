import "server-only";
import sharp from "sharp";
import { readOriginal } from "@/lib/image-thumb";

const LOGO_FETCH_MS = 5_000;
const LOGO_RETRY_MS = 5 * 60_000;
let logoCache: { url: string; png: Buffer } | null = null;
const logoFailed = new Map<string, number>();

/**
 * The uploaded logo as a PNG small enough for a PDF (pdfkit reads PNG and JPEG only; an upload can also be WebP, GIF or
 * AVIF). Fetched from the image host only (the same rule as the product thumbnails) and kept for the next receipt. Returns
 * null — and the PDF draws the monogram instead — when the picture can't be had: a receipt is never held up for its logo,
 * and a dead address is not asked again for a few minutes.
 */
export async function getLogoPng(url: string): Promise<Buffer | null> {
  if (logoCache?.url === url) return logoCache.png;
  const failedAt = logoFailed.get(url);
  if (failedAt && Date.now() - failedAt < LOGO_RETRY_MS) return null;
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const original = await Promise.race([
      readOriginal(url),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("logo took too long")), LOGO_FETCH_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    const png = await sharp(original, { failOn: "none" })
      .rotate()
      .resize({ width: 600, height: 200, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    logoCache = { url, png };
    return png;
  } catch (e) {
    logoFailed.set(url, Date.now());
    console.warn("[receipt] logo not used in the PDF:", e instanceof Error ? e.message : e);
    return null;
  }
}
