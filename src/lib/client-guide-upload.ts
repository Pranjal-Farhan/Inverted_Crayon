import { prepareImageForUpload } from "@/lib/client-image";
import type { SizeGuideImage } from "@/lib/size-guide";

/** Browser side of the size-guide picture upload: one picture per request to
 * /api/admin/size-guides/images (a plain XHR, like the product photos — see client-upload.ts). */

const REQUEST_TIMEOUT_MS = 100_000;
const ACCEPTED = /^image\/(jpeg|png|webp|gif|avif)$/;

export type GuideUploadResult = { images: SizeGuideImage[]; failed: { name: string; error: string }[] };

function httpMessage(status: number): string {
  if (status === 401 || status === 403) return "You're signed out or not allowed to edit size guides — reload the page and sign in again.";
  if (status === 413) return "The host refused this picture as too large.";
  if (status === 504 || status === 502) return "The server gave up waiting for the image host. Try again in a minute.";
  return `Upload failed (HTTP ${status}).`;
}

function post(file: File, onPct: (pct: number) => void): Promise<{ url: string } | { error: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/size-guides/images");
    xhr.timeout = REQUEST_TIMEOUT_MS;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onPct(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let body: { ok?: boolean; url?: string; error?: string } | null = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && body?.ok && body.url) resolve({ url: body.url });
      else resolve({ error: body?.error ?? httpMessage(xhr.status) });
    };
    xhr.onerror = () => resolve({ error: "Couldn't reach the server — check your connection and try again." });
    xhr.ontimeout = () => resolve({ error: `No answer from the server after ${REQUEST_TIMEOUT_MS / 1000}s — try again.` });
    xhr.onabort = () => resolve({ error: "The upload was cancelled." });
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

/** The picture's own pixel size, so the customer page can reserve space and show it uncropped. */
async function readSize(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/** Uploads pictures one at a time, in order; never throws — every failure comes back in `failed`
 * with the file's name while the others carry on. */
export async function uploadGuideImages(
  files: File[],
  opts: { onStatus?: (text: string) => void } = {},
): Promise<GuideUploadResult> {
  const images: SizeGuideImage[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const [index, original] of files.entries()) {
    const label = `${index + 1} of ${files.length}`;
    try {
      if (!ACCEPTED.test(original.type)) throw new Error("Only JPG, PNG, WEBP, GIF or AVIF pictures are accepted.");
      opts.onStatus?.(`Preparing picture ${label}…`);
      const file = await prepareImageForUpload(original);
      const size = await readSize(file);
      const res = await post(file, (pct) => opts.onStatus?.(`Sending picture ${label} — ${pct}%…`));
      if ("error" in res) throw new Error(res.error);
      // If the browser couldn't read the size, 1000×1000 is only a placeholder for the layout — the
      // picture still shows at its own proportions (the page sizes it by width and lets height follow).
      images.push({ url: res.url, width: size?.width ?? 1000, height: size?.height ?? 1000 });
    } catch (e) {
      failed.push({ name: original.name, error: e instanceof Error ? e.message : "Upload failed." });
    }
  }
  return { images, failed };
}
