"use client";

import { useRef, useState } from "react";
import { uploadGuideImages } from "@/lib/client-guide-upload";
import { MAX_SIZE_GUIDE_IMAGES, type SizeGuideImage } from "@/lib/size-guide";

/**
 * The pictures of a size guide (a size-chart image, a "how to measure" diagram, …): upload, reorder
 * and remove. Used by both places a guide is edited — the reusable template editor
 * (SizeGuideTemplateManager.tsx) and a product's own Size guide panel (ProductEditorForm.tsx).
 * Pictures are shown centred, uncropped, on the customer's Size guide page, in this order.
 */
export function SizeGuideImages({ images, onChange }: { images: SizeGuideImage[]; onChange: (next: SizeGuideImage[]) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const room = MAX_SIZE_GUIDE_IMAGES - images.length;

  async function upload(list: FileList | File[]) {
    const files = [...list];
    if (files.length === 0 || busy) return;
    setErrors([]);
    const take = files.slice(0, Math.max(room, 0));
    const skipped = files.length - take.length;
    if (take.length === 0) {
      setErrors([`A size guide can have at most ${MAX_SIZE_GUIDE_IMAGES} pictures — remove one first.`]);
      return;
    }
    setBusy(true);
    const result = await uploadGuideImages(take, { onStatus: setStatus });
    onChange([...images, ...result.images]);
    setBusy(false);
    setStatus(null);
    setErrors([
      ...result.failed.map((f) => `${f.name}: ${f.error}`),
      ...(skipped > 0 ? [`${skipped} picture${skipped === 1 ? "" : "s"} left out — the limit is ${MAX_SIZE_GUIDE_IMAGES} per size guide.`] : []),
    ]);
    if (inputRef.current) inputRef.current.value = "";
  }

  function move(i: number, by: -1 | 1) {
    const j = i + by;
    if (j < 0 || j >= images.length) return;
    const next = [...images];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void upload(e.dataTransfer.files);
      }}
      className={`border border-dashed p-3 ${dragging ? "border-lime bg-lime/[0.06]" : "border-line-2"}`}
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-label text-[13px] tracking-[1.2px] text-muted">PICTURES — {images.length} of {MAX_SIZE_GUIDE_IMAGES}</p>
        <p className="text-[12px] text-muted-2">Shown centred on the customer&apos;s Size guide page, in this order.</p>
      </div>

      {images.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-3">
          {images.map((img, i) => (
            <li key={`${img.url}-${i}`} className="w-[132px]">
              <div className="grid h-[132px] place-items-center border border-line-2 bg-ink">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.url} alt={`Size guide picture ${i + 1}`} width={img.width} height={img.height} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="mt-1 flex items-center justify-between text-[12px]">
                <span className="text-muted-2">{i + 1}</span>
                <span className="flex items-center gap-2">
                  <button type="button" onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label={`Move picture ${i + 1} earlier`} className="text-muted hover:text-paper disabled:opacity-30">
                    ←
                  </button>
                  <button type="button" onClick={() => move(i, 1)} disabled={busy || i === images.length - 1} aria-label={`Move picture ${i + 1} later`} className="text-muted hover:text-paper disabled:opacity-30">
                    →
                  </button>
                  <button type="button" disabled={busy} onClick={() => onChange(images.filter((_, idx) => idx !== i))} aria-label={`Remove picture ${i + 1}`} className="text-muted hover:text-error disabled:opacity-30">
                    ✕ Remove
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy || room <= 0}
          className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
        >
          + Upload pictures
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          className="sr-only"
          aria-label="Upload size guide pictures"
          onChange={(e) => e.target.files && void upload(e.target.files)}
        />
        <span className="text-[12px] text-muted-2">or drop them here — JPG, PNG, WEBP, GIF or AVIF.</span>
        {status && <span role="status" className="text-[12px] text-cyan">{status}</span>}
      </div>
      {errors.length > 0 && (
        <ul className="mt-2 text-[12px] text-error">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
