import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getAllActiveProductSlugs, getCachedProductForPDP } from "@/lib/get-product";
import { TagPill } from "@/components/ui/TagPill";
import { AddToCartForm } from "@/components/storefront/AddToCartForm";
import { ProductCard } from "@/components/ui/ProductCard";
import { ProductGallery } from "@/components/storefront/ProductGallery";
import { ProductDescription } from "@/components/storefront/ProductDescription";
import { TrackRecentlyViewed, RecentlyViewedRail } from "@/components/storefront/RecentlyViewed";
import { MetaViewContent } from "@/components/analytics/MetaPixel";
import { formatTaka } from "@/lib/money";
import { toNumber } from "@/lib/money";
import { parseSizeGuide } from "@/lib/size-guide";
import { getPreorderGuidelines } from "@/lib/preorder-guidelines";
import { pickAccent } from "@/lib/accent-color";
import { Crown } from "@/components/brand/Crown";
import { WishlistButton } from "@/components/storefront/WishlistButton";
import { DiscountPriceTag } from "@/components/brand/DiscountPriceTag";

type Props = { params: Promise<{ slug: string }> };

// 300s rather than the usual 3600s safety net: this page shows sale pricing
// (display.onSale/salePrice). See src/actions/admin-products.ts for the revalidateTag calls that
// invalidate this on demand (an actual edit); this timer is the backstop. Checkout always reads
// price fresh from the DB (src/actions/checkout.ts), so a stale badge here is cosmetic, never an
// overcharge.
export const revalidate = 300;

export async function generateStaticParams() {
  const slugs = await getAllActiveProductSlugs();
  return slugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getCachedProductForPDP(slug);
  if (!data) return {};
  return { title: data.product.seoTitle ?? data.product.title, description: data.product.seoDescription ?? undefined };
}

export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const data = await getCachedProductForPDP(slug);
  if (!data) notFound();
  const { product, display, related, variantPrices } = data;
  const preorderGuidelines = await getPreorderGuidelines();

  // Wishlist-saved state and login state are both read client-side (WishlistButton) so this
  // page itself never calls cookies()/getCustomerSession() and can stay static/ISR — see
  // src/lib/use-logged-in.ts.
  const accent = pickAccent(product.id);
  const genderLabel = product.gender === "MEN" ? "Men" : product.gender === "WOMEN" ? "Women" : "Unisex";
  const genderPath = product.gender === "WOMEN" ? "women" : "men";
  const hasSizeGuide = parseSizeGuide(product.sizeGuide) !== null;
  const prices = Object.values(variantPrices);
  const lowestPrice = prices.length ? Math.min(...prices) : 0; // what the page leads with, for the Meta ViewContent event

  const variantOptions = product.variants.map((v) => ({
    id: v.id,
    size: v.size,
    color: v.color,
    colorHex: v.colorHex,
    stockQty: v.stockQty,
    price: variantPrices[v.id],
    preorderAdvanceAmount: v.preorderAdvanceAmount != null ? toNumber(v.preorderAdvanceAmount) : null,
    lowStockThreshold: v.lowStockThreshold,
    noPreorder: v.noPreorder,
  }));

  return (
    <section className="pg pb-16">
      <TrackRecentlyViewed productId={product.id} />
      <MetaViewContent productId={product.id} title={product.title} price={lowestPrice} />
      <div className="grid grid-cols-1 gap-10 py-5.5 desktop:grid-cols-[1.05fr_1fr]">
        <div>
          <ProductGallery
            images={product.images.map((img) => ({ id: img.id, url: img.url || undefined, accentColor: img.accentColor, alt: img.alt }))}
            fallbackAccent={accent}
            // Out of stock is a small tag on the photo, never a dimmed photo.
            stockTag={display.soldOut ? (display.hasPreorderableVariant ? "preorder-open" : "soldout") : null}
          />
        </div>

        <div className="min-w-0">
          <div className="font-label text-sm tracking-[1.4px] text-muted">
            <Link href={`/${genderPath}`}>{genderLabel}</Link> / {product.category.name} / {product.title}
          </div>

          <div className="statebar my-3 flex gap-2">
            <span className={`px-2.5 py-1 font-label text-[13px] tracking-[1px] ${!display.soldOut ? "bg-white text-ink" : "bg-panel-2 text-muted"}`}>
              IN STOCK
            </span>
            <span className={`px-2.5 py-1 font-label text-[13px] tracking-[1px] ${display.isPreorder || display.hasPreorderableVariant ? "bg-white text-ink" : "bg-panel-2 text-muted"}`}>
              PREORDER
            </span>
            <span className={`px-2.5 py-1 font-label text-[13px] tracking-[1px] ${display.soldOut ? "bg-white text-ink" : "bg-panel-2 text-muted"}`}>
              SOLD OUT
            </span>
          </div>

          <h1 className="font-impact text-[clamp(30px,4.4vw,46px)] uppercase leading-[0.9]">{product.title}</h1>

          <div className="price my-1.5 text-[30px]">
            {display.onSale && display.salePrice != null ? (
              <DiscountPriceTag id={product.id} basePrice={display.basePrice} salePrice={display.salePrice} size="lg" />
            ) : (
              formatTaka(display.basePrice)
            )}
          </div>

          {display.isPreorder && (
            <div className="mb-4 flex items-center gap-2.5 border border-dashed border-yellow bg-yellow/[0.07] px-3.5 py-2.5 text-sm">
              <Crown className="h-[22px] w-6 text-yellow" />
              Preorder — yours before it drops. Our sales agent will reach out to confirm the details.
            </div>
          )}

          <div className="mt-2 mb-3 flex flex-wrap gap-1.5">
            {display.isLimited && <TagPill kind="limited" />}
            {display.isBestseller && <TagPill kind="bestseller" />}
            {display.isNew && <TagPill kind="new" />}
          </div>

          <AddToCartForm
            productId={product.id}
            slug={product.slug}
            title={product.title}
            variants={variantOptions}
            accentColor={accent.color}
            preorderGuidelines={preorderGuidelines}
            deliveryChargeInsideDhaka={
              product.deliveryChargeInsideDhaka != null ? toNumber(product.deliveryChargeInsideDhaka) : null
            }
            deliveryChargeOutsideDhaka={
              product.deliveryChargeOutsideDhaka != null ? toNumber(product.deliveryChargeOutsideDhaka) : null
            }
          />

          {product.freeDelivery !== "NONE" && (
            <div className="mt-3 inline-flex items-center gap-2 border border-lime/40 bg-lime/[0.08] px-3 py-1.5 text-[13px] text-lime">
              <TruckIcon className="h-4 w-4" />
              Free delivery — {product.freeDelivery === "INSIDE_DHAKA" ? "Inside Dhaka" : "Nationwide"}
            </div>
          )}

          <div className="mt-5 mb-1 flex items-center justify-between">
            {/* Only products whose admins entered a size guide get the link — there's no default chart. */}
            {hasSizeGuide ? (
              <p className="font-label text-sm text-cyan">
                <Link href={`/size-guide?product=${product.slug}`} prefetch={false}>Size guide →</Link>
              </p>
            ) : (
              <span />
            )}
            <WishlistButton productId={product.id} />
          </div>

          <div className="my-5 flex items-center gap-2 font-scrawl text-[15px] text-pink">
            <Crown className="h-6 w-6" /> Made to stand out.
          </div>
        </div>
      </div>

      <ProductDescription copy={{ mood: product.mood ?? product.description, build: product.build, wear: product.howToWear }} />

      {related.length > 0 && (
        <>
          <div className="sh my-8 flex items-center gap-3 font-scrawl text-[30px]">
            Complete the look <Crown className="h-6 w-[34px] text-lime" />
          </div>
          <div className="grid grid-cols-2 desktop:grid-cols-4 gap-5">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </>
      )}

      <RecentlyViewedRail excludeProductId={product.id} />
    </section>
  );
}

function TruckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M2 7h11v9H2z" />
      <path d="M13 10h4l4 3v3h-8z" />
      <circle cx="6.5" cy="18.5" r="1.5" />
      <circle cx="17.5" cy="18.5" r="1.5" />
    </svg>
  );
}
