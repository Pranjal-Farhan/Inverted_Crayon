import { toNumber } from "@/lib/money";
import type { Product, ProductImage, ProductTag, Tag, Variant } from "@/generated/prisma/client";

/**
 * Tags are first-class (Build Spec §10, §05). Preorder / New / Limited /
 * Bestseller are stored on ProductTag; Sale is derived from the product's own
 * discount; Sold-out is derived from variant stock. This module is the one
 * place that reacts to that state so every surface (card, PDP, cart,
 * checkout) stays consistent.
 */

export type ProductWithRelations = Product & {
  variants: Variant[];
  images: ProductImage[];
  tags: (ProductTag & { tag: Tag })[];
  category: { id: string; name: string; slug: string };
};

export type ProductDisplay = {
  id: string;
  slug: string;
  title: string;
  gender: Product["gender"];
  categoryName: string;
  categorySlug: string;
  images: ProductImage[];
  basePrice: number;
  salePrice: number | null;
  onSale: boolean;
  isNew: boolean;
  isLimited: boolean;
  isBestseller: boolean;
  isPreorder: boolean;
  soldOut: boolean;
  totalStock: number;
  publishedAt: Date | null;
  /** True when at least one variant is out of stock but admin-configured to still sell as a preorder. */
  hasPreorderableVariant: boolean;
};

const NEW_WINDOW_DAYS = 21;

/** A standing markdown set directly on the product (admin-products.ts's Discount field) —
 * no start/end date, on until an admin removes it. */
function directDiscountPrice(
  product: Pick<Product, "discountType" | "discountValue">,
  basePrice: number,
): number | null {
  if (!product.discountType || product.discountValue == null) return null;
  const value = toNumber(product.discountValue);
  if (product.discountType === "PERCENT") return Math.round(basePrice * (1 - value / 100) * 100) / 100;
  return Math.max(basePrice - value, 0);
}

/**
 * The product's sale price, or null when it has no discount. Used by deriveProductDisplay below
 * AND checkout.ts's authoritative per-line pricing (via variantUnitPrice), so a discounted
 * product is never shown marked down but charged full price (or vice versa). `basePrice` is
 * whatever this specific price should discount from — the product's own basePrice for display,
 * or a line's priceOverride-or-basePrice at checkout.
 */
export function bestSalePrice(
  product: Pick<Product, "discountType" | "discountValue">,
  basePrice: number,
): number | null {
  return directDiscountPrice(product, basePrice);
}

/**
 * A cart line's authoritative unit price: the variant's own override (or the product's base
 * price), marked down by the product's discount if it has one. The one rule checkout.ts and
 * coupon pricing (src/lib/coupon.ts) both price a line by, so a coupon is always computed from
 * exactly the number the order is charged.
 */
export function variantUnitPrice(
  variant: Pick<Variant, "priceOverride">,
  product: Pick<Product, "discountType" | "discountValue" | "basePrice">,
): number {
  const base = variant.priceOverride != null ? toNumber(variant.priceOverride) : toNumber(product.basePrice);
  return bestSalePrice(product, base) ?? base;
}

export function deriveProductDisplay(
  product: ProductWithRelations,
  now: Date = new Date(),
): ProductDisplay {
  const basePrice = toNumber(product.basePrice);
  const totalStock = product.variants.reduce((sum, v) => sum + v.stockQty, 0);
  const soldOut = product.variants.length > 0 && totalStock === 0;
  const hasPreorderableVariant = product.variants.some(variantPreorderEligible);

  const bestPrice = bestSalePrice(product, basePrice);
  // A sold-out product that can still be preordered is still being sold, so its markdown still
  // shows — checkout charges the marked-down price for a preorder either way (variantUnitPrice),
  // and a page showing the full price above a "৳2,500 · Preorder" line would contradict itself.
  const onSale = bestPrice != null && bestPrice < basePrice && (!soldOut || hasPreorderableVariant);
  const salePrice = onSale ? bestPrice : null;

  const preorderTag = product.tags.find((t) => t.tag.type === "PREORDER");
  const limitedTag = product.tags.find((t) => t.tag.type === "LIMITED");
  const bestsellerTag = product.tags.find((t) => t.tag.type === "BESTSELLER");
  const newTag = product.tags.find((t) => t.tag.type === "NEW");

  const publishedRecently =
    product.publishedAt != null &&
    now.getTime() - new Date(product.publishedAt).getTime() < NEW_WINDOW_DAYS * 24 * 60 * 60 * 1000;

  return {
    id: product.id,
    slug: product.slug,
    title: product.title,
    gender: product.gender,
    categoryName: product.category.name,
    categorySlug: product.category.slug,
    images: product.images,
    basePrice,
    salePrice,
    onSale,
    isNew: Boolean(newTag) || publishedRecently,
    isLimited: Boolean(limitedTag),
    isBestseller: Boolean(bestsellerTag),
    isPreorder: Boolean(preorderTag),
    soldOut,
    totalStock,
    publishedAt: product.publishedAt,
    hasPreorderableVariant,
  };
}

export function variantIsSoldOut(variant: Pick<Variant, "stockQty">): boolean {
  return variant.stockQty <= 0;
}

/**
 * Single source of truth for "can this specific out-of-stock size/color still be bought as a
 * preorder". Every sold-out size is open to preorder automatically — the admin's per-size
 * `noPreorder` switch is the only way to say "no", for a size that won't come back. It applies the
 * same to a genuinely pre-launch product (every size starts at 0 stock) and to an ordinary
 * product where one size just sold out. The checkout re-checks this on the server.
 */
export function variantPreorderEligible(variant: Pick<Variant, "stockQty" | "noPreorder">): boolean {
  return variant.stockQty <= 0 && !variant.noPreorder;
}

export function variantPrice(product: Pick<Product, "basePrice">, variant: Pick<Variant, "priceOverride">): number {
  return variant.priceOverride != null ? toNumber(variant.priceOverride) : toNumber(product.basePrice);
}
