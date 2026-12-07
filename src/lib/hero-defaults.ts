/**
 * What the homepage hero slideshow is made of.
 *  - NEWEST: the newest live products that have a photo, newest first (the default).
 *  - PICKED: products the owner chose, in the order they chose them.
 *  - IMAGES: plain pictures the owner uploaded (no product behind them, so nothing to click through to).
 */
export type HeroSource = "NEWEST" | "PICKED" | "IMAGES";

/** How many products the slideshow may hold. The newest list the homepage already loads is 21 long. */
export const HERO_MIN_COUNT = 3;
export const HERO_MAX_COUNT = 20;
export const HERO_DEFAULT_COUNT = 12;

/** Time each slide stays up before the slideshow moves on by itself (it used to be 4500). */
export const HERO_AUTOPLAY_MS = 2250;

export type HeroData = {
  eyebrow: string;
  headline: string;
  sub: string;
  subBold: string;
  badge: string;
  brandName: string;
  motto: string;
  logoImageUrl: string | null;
  /** Uploaded pictures — what the slideshow shows when `heroSource` is "IMAGES", and what it falls back to when there are no products to show. */
  heroImages: string[];
  backgroundColor: string | null;
  heroSource: HeroSource;
  /** With `heroSource` "NEWEST": how many of the newest products to show. */
  heroCount: number;
  /** With `heroSource` "PICKED": product ids, in slide order. */
  heroProductIds: string[];
};

export const DEFAULT_HERO: HeroData = {
  eyebrow: "Color outside the norm.",
  headline: "Invert the ordinary.",
  sub: "Streetwear made for disruptors.",
  subBold: "Bold. Unfiltered. Inverted.",
  badge: "New drop live now",
  brandName: "Inverted Crayon",
  motto: "Stay Inverted",
  logoImageUrl: null,
  heroImages: [],
  backgroundColor: null,
  heroSource: "NEWEST",
  heroCount: HERO_DEFAULT_COUNT,
  heroProductIds: [],
};

export function clampHeroCount(value: unknown): number {
  if (value === null || value === undefined || value === "") return HERO_DEFAULT_COUNT;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return HERO_DEFAULT_COUNT;
  return Math.min(HERO_MAX_COUNT, Math.max(HERO_MIN_COUNT, n));
}

/**
 * The three slideshow settings, forced into range. Used when the owner saves (so nothing odd is ever
 * stored) and when the homepage reads the block (so a block saved by an older version, or edited by
 * hand, can never break the page).
 */
export function normalizeHeroSlideshow(
  data: Partial<HeroData>,
): Pick<HeroData, "heroSource" | "heroCount" | "heroProductIds"> {
  const heroSource: HeroSource = data.heroSource === "PICKED" || data.heroSource === "IMAGES" ? data.heroSource : "NEWEST";
  const ids = Array.isArray(data.heroProductIds)
    ? data.heroProductIds.filter((id): id is string => typeof id === "string" && id !== "")
    : [];
  return {
    heroSource,
    heroCount: clampHeroCount(data.heroCount),
    heroProductIds: [...new Set(ids)].slice(0, HERO_MAX_COUNT),
  };
}
