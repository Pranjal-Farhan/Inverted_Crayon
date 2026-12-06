import type { SizeGuideImage } from "@/lib/size-guide";

/**
 * The size-chart pictures an admin uploaded for a size guide, centred on the page, one under the
 * other, each at its own proportions — never cropped, never stretched. A picture smaller than the
 * column keeps its own size (so a small chart stays sharp) and sits in the middle; a larger one
 * shrinks to fit the column, which is the full width on a phone. Tapping one opens it full size in
 * a new tab, where it can be pinched and zoomed — useful for the small print on a chart.
 *
 * A plain <img> on purpose: width/height come from the upload, so the page reserves the right space
 * before the picture arrives and nothing jumps.
 */
export function SizeGuidePictures({ images, title }: { images: SizeGuideImage[]; title: string }) {
  return (
    <div className="mx-auto mt-5 flex w-full max-w-[900px] flex-col items-center gap-6" data-testid="size-guide-pictures">
      {images.map((img, i) => (
        <a
          key={`${img.url}-${i}`}
          href={img.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block max-w-full"
          aria-label={`Open picture ${i + 1} of ${images.length} full size`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={img.url}
            alt={`${title} size guide${images.length > 1 ? `, picture ${i + 1} of ${images.length}` : ""}`}
            width={img.width}
            height={img.height}
            loading={i === 0 ? "eager" : "lazy"}
            decoding="async"
            className="mx-auto block h-auto w-auto max-w-full border border-line"
          />
        </a>
      ))}
    </div>
  );
}
