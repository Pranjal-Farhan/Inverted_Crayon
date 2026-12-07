import { CrayonLoader } from "@/components/ui/CrayonLoader";

/**
 * What a route shows while its page is still being built (the `loading.tsx` files): the crayon game,
 * centred on the screen below the sticky header, over a block of the page's own height so the footer
 * doesn't jump up and down. It is laid over the viewport (position: fixed, never takes a click) rather
 * than sitting in the page, so it is in exactly the same place as the "navigating…" overlay that may
 * have been showing a moment before (NavigationPending.tsx) — the one hands over to the other and the
 * game carries on without a jump.
 */
export function PageLoader({ label = "Loading" }: { label?: string }) {
  return (
    <>
      <div className="min-h-[70vh]" aria-hidden="true" />
      <CrayonLoader size="page" caption={label} stage="viewport" />
    </>
  );
}
