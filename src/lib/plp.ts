import "server-only";
import { unstable_cache } from "next/cache";
import { db } from "@/lib/db";
import { deriveProductDisplay, type ProductDisplay } from "@/lib/product-view";
import { APPAREL_SIZES_XS, ONE_SIZE } from "@/lib/sizes";
import type { Prisma } from "@/generated/prisma/client";

export type PLPTag = "preorder" | "sale" | "new" | "limited" | "bestseller";
export type PLPSort = "newest" | "price-asc" | "price-desc" | "bestselling";
export type PriceBand = "under2k" | "2k-3k" | "3kplus";

export type PLPParams = {
  gender?: "MEN" | "WOMEN";
  categorySlug?: string;
  tag?: PLPTag;
  q?: string;
  sizes?: string[];
  colors?: string[];
  priceBand?: PriceBand;
  inStockOnly?: boolean;
  sort?: PLPSort;
  page?: number;
};

const PAGE_SIZE = 24;

const PLP_INCLUDE = {
  variants: true,
  // See PRODUCT_CARD_INCLUDE in public-cache.ts: an unordered fetch can hand ProductCard
  // any image in the gallery as the "cover" instead of the intended position-0 shot.
  images: { orderBy: { position: "asc" } },
  tags: { include: { tag: true } },
  category: true,
} satisfies Prisma.ProductInclude;

/**
 * Category/search/new/sale pages all stay dynamic (they read searchParams for filtering, which
 * forces per-request rendering regardless — see the Fix 2e writeup in the perf report), but the
 * expensive unfiltered catalog fetch underneath them doesn't need to re-run on every request.
 * Cached per (gender, categorySlug) scope — not per search query `q`, since that's free text with
 * effectively unbounded cardinality; `q` is instead applied in-memory below, the same way the
 * other filters (tag/size/color/price/sort) already are.
 */
function getCachedCatalogForScope(gender: PLPParams["gender"], categorySlug: string | undefined) {
  return unstable_cache(
    async () => {
      const where: Prisma.ProductWhereInput = { status: "ACTIVE" };
      // A Unisex product belongs on both the Men and Women floors — matching the branch's own
      // gender plus UNISEX (rather than strict equality) is what surfaces it there without
      // duplicating the product row. See the Category model's doc comment in schema.prisma.
      if (gender) where.gender = { in: [gender, "UNISEX"] };
      // Category slugs aren't globally unique (the same slug exists once per gender branch —
      // "jeans" under Men, Women, and Unisex are three different rows), so this matches by text
      // only; combined with the gender filter above it naturally picks up the right branch's row
      // (or, for a Unisex product under /men or /women, its own Unisex row by the same slug).
      if (categorySlug) where.category = { slug: categorySlug };
      // A Unisex product can also be listed under a chosen Men / Women subcategory (Product.menCategoryId /
      // womenCategoryId, picked in the product editor): on that branch's page for that subcategory it is
      // included as well, even though its own category (a Unisex one) has a different slug.
      if (gender && categorySlug) {
        const alsoListed: Prisma.ProductWhereInput =
          gender === "MEN" ? { menCategory: { slug: categorySlug } } : { womenCategory: { slug: categorySlug } };
        const { category, ...base } = where;
        return db.product.findMany({
          where: { ...base, OR: [{ category }, { gender: "UNISEX", ...alsoListed }] },
          include: PLP_INCLUDE,
        });
      }

      return db.product.findMany({ where, include: PLP_INCLUDE });
    },
    ["public-plp-catalog", gender ?? "all", categorySlug ?? "all"],
    // revalidate: 300 — a safety net: this result carries every product's derived sale pricing.
    // See the module doc on src/lib/public-cache.ts for why the page-level `export const
    // revalidate` on the pages that call this doesn't substitute for this.
    { tags: ["products"], revalidate: 300 },
  )();
}

export type PLPCatalogItem = ProductDisplay & {
  /** Distinct variant sizes/colors for this product — carried alongside ProductDisplay so a
   * client-side filter (src/lib/plp-filter.ts) can filter by size/color without needing the raw
   * Prisma variant rows. */
  sizes: string[];
  colors: string[];
};

/**
 * Server-side fetch of the full, unfiltered, already-scoped catalog for a gender/category —
 * used by /men/[category], /women/[category], /new, /sale, now that those pages are static and
 * do all filtering/sorting/pagination client-side (see StaticPLPView.tsx / StaticPLPClient.tsx).
 * Deliberately returns every item, not just one page of PAGE_SIZE — the static HTML this
 * produces is what a crawler sees, so every product in the category should be a real link in it.
 */
export async function getPLPCatalog(
  gender: PLPParams["gender"],
  categorySlug: string | undefined,
): Promise<PLPCatalogItem[]> {
  const products = await getCachedCatalogForScope(gender, categorySlug);
  return products.map((p) => ({
    ...deriveProductDisplay(p),
    sizes: [...new Set(p.variants.map((v) => v.size))],
    colors: [...new Set(p.variants.map((v) => v.color))],
  }));
}

export async function getPLPResults(params: PLPParams) {
  const products = await getCachedCatalogForScope(params.gender, params.categorySlug);

  const variantsByProduct = new Map(products.map((p) => [p.id, p.variants]));
  let display: ProductDisplay[] = products.map((p) => deriveProductDisplay(p));

  if (params.q) {
    const q = params.q.toLowerCase();
    display = display.filter((d) => d.title.toLowerCase().includes(q));
  }

  if (params.tag === "sale") display = display.filter((d) => d.onSale);
  if (params.tag === "preorder") display = display.filter((d) => d.isPreorder);
  if (params.tag === "new") display = display.filter((d) => d.isNew);
  if (params.tag === "limited") display = display.filter((d) => d.isLimited);
  if (params.tag === "bestseller") display = display.filter((d) => d.isBestseller);

  if (params.sizes?.length) {
    display = display.filter((d) => variantsByProduct.get(d.id)!.some((v) => params.sizes!.includes(v.size)));
  }
  if (params.colors?.length) {
    display = display.filter((d) => variantsByProduct.get(d.id)!.some((v) => params.colors!.includes(v.color)));
  }
  if (params.priceBand) {
    display = display.filter((d) => {
      const p = d.salePrice ?? d.basePrice;
      if (params.priceBand === "under2k") return p < 2000;
      if (params.priceBand === "2k-3k") return p >= 2000 && p <= 3000;
      return p > 3000;
    });
  }
  if (params.inStockOnly) display = display.filter((d) => !d.soldOut);

  const sort = params.sort ?? "newest";
  display = [...display].sort((a, b) => {
    if (sort === "price-asc") return (a.salePrice ?? a.basePrice) - (b.salePrice ?? b.basePrice);
    if (sort === "price-desc") return (b.salePrice ?? b.basePrice) - (a.salePrice ?? a.basePrice);
    if (sort === "bestselling") return Number(b.isBestseller) - Number(a.isBestseller);
    // newest
    const at = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const bt = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return bt - at;
  });

  const total = display.length;
  const page = Math.max(params.page ?? 1, 1);
  const items = display.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // Sorted into the fixed canonical order (S…XXXL, then One Size) rather than whatever order
  // they happened to turn up in across products — matches the size filter's display order to
  // the PDP's own.
  const sizeOrder = [...APPAREL_SIZES_XS, ONE_SIZE];
  const availableSizes = [...new Set(products.flatMap((p) => p.variants.map((v) => v.size)))].sort(
    (a, b) => sizeOrder.indexOf(a) - sizeOrder.indexOf(b),
  );
  const availableColors = [...new Set(products.flatMap((p) => p.variants.map((v) => v.color)))];

  return {
    items,
    total,
    page,
    pageSize: PAGE_SIZE,
    hasMore: page * PAGE_SIZE < total,
    availableSizes,
    availableColors,
  };
}
