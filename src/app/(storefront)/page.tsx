import Image from "next/image";
import Link from "next/link";
import {
  getCachedProductById,
  getContentBlock,
  getHomeCategoryExplorerData,
  getHomeHeroProducts,
  getHomeNewProducts,
} from "@/lib/public-cache";
import { deriveProductDisplay } from "@/lib/product-view";
import { PlaceholderFrame } from "@/components/ui/PlaceholderFrame";
import { Button } from "@/components/ui/Button";
import { Crown } from "@/components/brand/Crown";
import { pickAccent } from "@/lib/accent-color";
import { toNumber } from "@/lib/money";
import { AddToCartForm } from "@/components/storefront/AddToCartForm";
import { getPreorderGuidelines } from "@/lib/preorder-guidelines";
import { HeroCarousel } from "@/components/storefront/HeroCarousel";
import { HeroSlideCounter, HeroSlideshow } from "@/components/storefront/HeroSlideshow";
import { ScrambleHeadline } from "@/components/storefront/ScrambleHeadline";
import { CrayonScribble } from "@/components/brand/CrayonScribble";
import { CategoryExplorer } from "@/components/storefront/CategoryExplorer";
import { NewInGrid } from "@/components/storefront/NewInGrid";
import { DEFAULT_HERO, normalizeHeroSlideshow, type HeroData } from "@/lib/hero-defaults";
import { buildHeroSlides } from "@/lib/hero-slides";
import { parseFeaturedDrop } from "@/lib/featured-drop-defaults";
import { DEFAULT_GENDER_CARDS, type GenderCardsData } from "@/lib/gender-cards-defaults";

// 300s rather than the usual 3600s safety net: this page shows sale pricing (onSale/salePrice),
// so a change that slips past an admin action's revalidateTag is caught by this timer. Checkout
// recomputes price fresh from the DB regardless (src/actions/checkout.ts), so the risk here is a
// stale *displayed* badge/price for up to 5 minutes, never an actual overcharge.
export const revalidate = 300;

export default async function HomePage() {
  const [heroBlock, featuredBlock, genderCardsBlock, newProductsRaw, explorerData, preorderGuidelines] = await Promise.all([
    getContentBlock("home_hero"),
    getContentBlock("home_featured_drop"),
    getContentBlock("home_gender_cards"),
    getHomeNewProducts(),
    // Categories + a capped product preview per category, for the homepage drill-down — same
    // taxonomy the admin already manages from /admin/categories (§5.1).
    getHomeCategoryExplorerData(),
    getPreorderGuidelines(),
  ]);

  const heroStored = { ...DEFAULT_HERO, ...(heroBlock?.data as Partial<HeroData> | undefined) };
  const hero: HeroData = { ...heroStored, ...normalizeHeroSlideshow(heroStored) };
  const [headlineFirst, ...headlineRest] = hero.headline.split(" ");
  const headlineRestText = headlineRest.join(" ");
  const genderCards: GenderCardsData = {
    ...DEFAULT_GENDER_CARDS,
    ...(genderCardsBlock?.data as Partial<GenderCardsData> | undefined),
  };

  // The hero slideshow: products (the newest, or the ones the owner picked) or uploaded pictures.
  const pickedHeroProducts =
    hero.heroSource === "PICKED" && hero.heroProductIds.length > 0 ? await getHomeHeroProducts(hero.heroProductIds) : [];
  const heroSlides = buildHeroSlides({ hero, newest: newProductsRaw, picked: pickedHeroProducts });

  // The Featured drop: the product the owner picked (or the newest one), unless the owner has
  // turned the section off in the admin. A picked product that is no longer live gives way to the newest.
  const featuredDrop = parseFeaturedDrop(featuredBlock?.data);
  const featuredPick = featuredDrop.enabled && featuredDrop.productId ? await getCachedProductById(featuredDrop.productId) : null;
  const featuredProduct = !featuredDrop.enabled ? null : featuredPick?.status === "ACTIVE" ? featuredPick : (newProductsRaw[0] ?? null);

  const newInHasMore = newProductsRaw.length > 20;
  const newProducts = newProductsRaw.slice(0, 20).map((p) => deriveProductDisplay(p));
  const featuredDisplay = featuredProduct ? deriveProductDisplay(featuredProduct) : null;
  const featuredAccent = featuredProduct ? pickAccent(featuredProduct.id) : null;
  const featuredImage = featuredProduct?.images.find((img) => img.url)?.url;

  const explorerMen = explorerData.men.map((c) => ({ id: c.id, name: c.name, slug: c.slug, imageUrl: c.imageUrl, gender: c.gender }));
  const explorerWomen = explorerData.women.map((c) => ({ id: c.id, name: c.name, slug: c.slug, imageUrl: c.imageUrl, gender: c.gender }));
  const explorerProductsByCategory = Object.fromEntries(
    Object.entries(explorerData.productsByCategory).map(([categoryId, products]) => [
      categoryId,
      products.map((p) => deriveProductDisplay(p)),
    ]),
  );

  return (
    <>
      {/* HERO */}
      <HeroSlideshow slides={heroSlides}>
        <div
          className="grid grid-cols-1 gap-7 py-10 desktop:grid-cols-[1.05fr_1fr]"
          style={hero.backgroundColor ? { backgroundColor: hero.backgroundColor } : undefined}
        >
          <div className="relative">
            <span className="font-scrawl flex items-center gap-2 text-[15px]">
              {hero.eyebrow} <Crown className="h-6 w-8 text-white" />
            </span>
            <h1 className="font-impact mt-3 text-[clamp(54px,7.5vw,110px)] uppercase leading-[0.82]">
              <ScrambleHeadline first={headlineFirst} rest={headlineRestText} />
            </h1>
            <div className="my-5 h-[5px] w-[min(400px,78%)] -rotate-[0.6deg] bg-white" />
            <p className="mb-6.5 max-w-[32ch] text-[#dcdcda]">
              {hero.sub}
              <br />
              <b className="font-scrawl font-normal">{hero.subBold}</b>
            </p>
            <Button href="/new" className="text-ink">Shop now</Button>
            <HeroSlideCounter className="mt-5.5" />
            <CrayonScribble
              id="hero"
              color="var(--color-ic-lime)"
              className="pointer-events-none absolute bottom-0 right-2 hidden h-20 w-28 -rotate-[8deg] opacity-90 desktop:block"
            />
          </div>
          <div className="relative">
            <div className="aspect-[3/3.3]">
              {heroSlides.length > 0 ? (
                <HeroCarousel />
              ) : (
                <PlaceholderFrame accentColor="#26a7e6" shape="circle" label="HERO · MODEL / BACK PRINT" className="h-full w-full" />
              )}
            </div>
            <div
              className="font-scrawl glitch-text absolute right-[2%] top-[3%] z-[6] text-right text-lg"
              data-text="Not NORMAL Never was."
            >
              Not <span className="relative text-[#cfcfcd] after:absolute after:-left-1 after:right-0 after:top-1/2 after:h-[3px] after:-rotate-[4deg] after:bg-pink after:content-['']">NORMAL</span>
              <br />
              <span className="text-yellow">Never</span> was.
            </div>
            <div className="font-scrawl pointer-events-none absolute right-[-4px] top-[36%] z-[6] -rotate-[8deg] rounded-full border-2 border-white px-4 py-3 text-center text-[15px] leading-none">
              <span className="text-pink">{hero.badge.split(" ").slice(0, 2).join(" ")}</span>
              <br />
              {hero.badge.split(" ").slice(2).join(" ") || "Live now"}
            </div>
          </div>
        </div>
      </HeroSlideshow>

      {/* CATEGORY SPOTLIGHT */}
      <div className="sh my-8 flex items-center gap-3 font-scrawl text-[30px]">
        Shop by category <Crown className="h-6 w-[34px] text-cyan" />
        <CrayonScribble id="collections-h" color="var(--color-ic-cyan)" className="h-6 w-10 -rotate-3 opacity-80" />
      </div>
      <CategoryExplorer
        maleImageUrl={genderCards.maleImageUrl}
        femaleImageUrl={genderCards.femaleImageUrl}
        men={explorerMen}
        women={explorerWomen}
        productsByCategory={explorerProductsByCategory}
      />

      {/* FEATURED DROP */}
      {featuredProduct && featuredDisplay && featuredAccent && (
        <>
          <div className="sh my-8 flex items-center gap-3 font-scrawl text-[30px]">
            Featured drop <Crown className="h-6 w-[34px] text-yellow" />
            <CrayonScribble id="featured-h" color="var(--color-ic-yellow)" className="h-6 w-10 rotate-2 opacity-80" />
          </div>
          <div className="grid grid-cols-1 gap-8 desktop:grid-cols-[1fr_1.2fr] items-center border border-line bg-panel p-6">
            <Link href={`/product/${featuredProduct.slug}`} className="relative block aspect-square">
              {featuredImage ? (
                <Image
                  src={featuredImage}
                  alt={featuredProduct.title}
                  fill
                  sizes="(min-width: 1024px) 45vw, 100vw"
                  quality={90}
                  className="object-cover"
                />
              ) : (
                <PlaceholderFrame
                  accentColor={featuredAccent.color}
                  shape={featuredAccent.shape}
                  label={featuredProduct.title.toUpperCase()}
                  className="h-full w-full"
                />
              )}
            </Link>
            <div className="min-w-0">
              <Link href={`/product/${featuredProduct.slug}`} className="inline-block hover:text-lime">
                <h3 className="font-impact text-3xl uppercase">{featuredProduct.title}</h3>
              </Link>
              <AddToCartForm
                productId={featuredProduct.id}
                slug={featuredProduct.slug}
                title={featuredProduct.title}
                variants={featuredProduct.variants.map((v) => ({
                  id: v.id,
                  size: v.size,
                  color: v.color,
                  colorHex: v.colorHex,
                  stockQty: v.stockQty,
                  price: v.priceOverride != null ? toNumber(v.priceOverride) : featuredDisplay.basePrice,
                  preorderAdvanceAmount: v.preorderAdvanceAmount != null ? toNumber(v.preorderAdvanceAmount) : null,
                  lowStockThreshold: v.lowStockThreshold,
                  noPreorder: v.noPreorder,
                }))}
                accentColor={featuredAccent.color}
                deliveryChargeInsideDhaka={
                  featuredProduct.deliveryChargeInsideDhaka != null
                    ? toNumber(featuredProduct.deliveryChargeInsideDhaka)
                    : null
                }
                deliveryChargeOutsideDhaka={
                  featuredProduct.deliveryChargeOutsideDhaka != null
                    ? toNumber(featuredProduct.deliveryChargeOutsideDhaka)
                    : null
                }
                preorderGuidelines={preorderGuidelines}
              />
            </div>
          </div>
        </>
      )}

      {/* NEW IN */}
      <div className="sh my-8 flex items-center gap-3 font-scrawl text-[30px]">
        New In <Crown className="h-6 w-[34px] text-pink" />
        <CrayonScribble id="newin-h" color="var(--color-ic-pink)" className="h-6 w-10 -rotate-2 opacity-80" />
      </div>
      <NewInGrid initialProducts={newProducts} initialHasMore={newInHasMore} />

      {/* TRACK YOUR ORDER */}
      <div className="sh my-8 flex items-center gap-3 font-scrawl text-[30px]">
        Track your order <Crown className="h-6 w-[34px] text-lime" />
        <CrayonScribble id="track-h" color="var(--color-ic-lime)" className="h-6 w-10 rotate-2 opacity-80" />
      </div>
      <div className="mb-16 max-w-[520px] border border-line bg-panel p-6">
        <p className="mb-3.5 text-sm text-muted">
          Enter your order number to see what&apos;s in it and whether it&apos;s shipped yet — no account needed.
        </p>
        <form className="flex gap-2.5" action="/order-status" method="get">
          <input
            name="number"
            placeholder="Order number"
            className="flex-1 border border-line-2 bg-ink px-3 py-2.5 outline-none focus:border-lime"
          />
          <Button type="submit" size="sm">
            Track
          </Button>
        </form>
      </div>
    </>
  );
}
