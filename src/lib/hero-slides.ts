import { pickAccent } from "@/lib/accent-color";
import { formatTaka } from "@/lib/money";
import { deriveProductDisplay, type ProductWithRelations } from "@/lib/product-view";
import { clampHeroCount, type HeroData } from "@/lib/hero-defaults";

/** One slide of the homepage hero slideshow — plain data, so it can be handed to the client carousel. */
export type HeroSlide = {
  /** Unique within the slideshow (a product id, or the picture's address). */
  key: string;
  imageUrl: string | null;
  /** Where a click goes: the product page. Null for a plain uploaded picture, which is not a link. */
  href: string | null;
  title: string | null;
  /** Ready-to-show prices (৳1,450). `wasPrice` is the crossed-out original, only when the product is on sale. */
  price: string | null;
  wasPrice: string | null;
  /** For the drawn placeholder shown when a product has no photo yet. */
  accentColor: string;
  shape: "x" | "circle" | "square";
};

function productSlide(product: ProductWithRelations): HeroSlide {
  const display = deriveProductDisplay(product);
  const accent = pickAccent(product.id);
  return {
    key: product.id,
    imageUrl: product.images.find((img) => img.url)?.url ?? null,
    href: `/product/${product.slug}`,
    title: product.title,
    price: formatTaka(display.onSale && display.salePrice != null ? display.salePrice : display.basePrice),
    wasPrice: display.onSale && display.salePrice != null ? formatTaka(display.basePrice) : null,
    accentColor: accent.color,
    shape: accent.shape,
  };
}

function pictureSlide(url: string): HeroSlide {
  return { key: url, imageUrl: url, href: null, title: null, price: null, wasPrice: null, accentColor: "#26a7e6", shape: "circle" };
}

/**
 * The slides for the homepage hero, from the owner's settings.
 *
 *  - NEWEST: the newest live products that have a photo (`heroCount` of them).
 *  - PICKED: the products the owner chose, in their order. A chosen product with no photo still gets a
 *    slide, drawn as the placeholder, so a pick never silently vanishes.
 *  - IMAGES: the pictures the owner uploaded.
 *
 * When the chosen source has nothing to show the next one stands in, so the hero is only ever empty
 * when the shop has neither products with photos nor uploaded pictures:
 *   NEWEST → pictures,  PICKED → newest → pictures,  IMAGES → newest.
 *
 * `newest` is the homepage's newest-first product list; `picked` is what getHomeHeroProducts returned.
 */
export function buildHeroSlides({
  hero,
  newest,
  picked,
}: {
  hero: Pick<HeroData, "heroSource" | "heroCount" | "heroImages">;
  newest: ProductWithRelations[];
  picked: ProductWithRelations[];
}): HeroSlide[] {
  const newestSlides = () =>
    newest
      .filter((p) => p.images.some((img) => img.url))
      .slice(0, clampHeroCount(hero.heroCount))
      .map(productSlide);
  const pickedSlides = () => picked.map(productSlide);
  const pictureSlides = () =>
    [...new Set((Array.isArray(hero.heroImages) ? hero.heroImages : []).filter((url) => typeof url === "string" && url))].map(pictureSlide);

  const order =
    hero.heroSource === "PICKED"
      ? [pickedSlides, newestSlides, pictureSlides]
      : hero.heroSource === "IMAGES"
        ? [pictureSlides, newestSlides]
        : [newestSlides, pictureSlides];

  for (const make of order) {
    const slides = make();
    if (slides.length > 0) return slides;
  }
  return [];
}
