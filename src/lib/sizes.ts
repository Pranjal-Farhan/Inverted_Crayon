/** The standard apparel size scale, in this exact order. A product doesn't have to carry all of
 * it: the admin picks which sizes a product comes in (the same ones for every color), and the shop
 * shows only those. The order never changes — see orderSizes(). */
export const APPAREL_SIZES = ["S", "M", "L", "XL", "XXL", "XXXL"] as const;
export type ApparelSize = (typeof APPAREL_SIZES)[number];

/** The same scale with XS in front, for apparel that is also made in XS. Chosen per product when
 * it's created ("Apparel with XS"); the 6-size products already in the shop stay as they are. */
export const APPAREL_SIZES_XS = ["XS", ...APPAREL_SIZES] as const;

/** Any list of sizes in the one canonical order (XS … XXXL, then One Size) — unknown sizes go last. */
export function orderSizes(sizes: Iterable<string>): string[] {
  const order: readonly string[] = [...APPAREL_SIZES_XS, ONE_SIZE];
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length);
  return [...new Set(sizes)].sort((a, b) => rank(a) - rank(b));
}

/** The sole size for non-apparel products (bags, beanies, snapbacks, sock sets) — a product is
 * either apparel (the 6 sizes above) or one-size, never a mix. */
export const ONE_SIZE = "One Size";

export type SizingMode = "APPAREL" | "APPAREL_XS" | "ONE_SIZE";

export function sizesForMode(mode: SizingMode): readonly string[] {
  return mode === "ONE_SIZE" ? [ONE_SIZE] : mode === "APPAREL_XS" ? APPAREL_SIZES_XS : APPAREL_SIZES;
}

/** Infers a product's sizing mode from whatever sizes its variants actually carry — used to
 * render an existing product's editor/PDP correctly without a dedicated stored field. */
export function detectSizingMode(sizes: Iterable<string>): SizingMode {
  let xs = false;
  for (const s of sizes) {
    if (s === ONE_SIZE) return "ONE_SIZE";
    if (s === "XS") xs = true;
  }
  return xs ? "APPAREL_XS" : "APPAREL";
}
